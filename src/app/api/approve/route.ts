import { authorizeAdmin } from "@/lib/dashboard/admin";
import { loadMarketConfig, mirrorBaseUrl, parseKey } from "@/lib/hedera/config";
import { readTopicEvents } from "@/lib/hcs/mirror";
import { approvePending } from "@/lib/market/round";
import { marketState } from "@/lib/market/state";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Admin: the human approval of a large payout. Signs the pending Hedera schedule with the
 * approver key, which completes the 2-of-2 vault signature and executes the transfer.
 * Body: { "schedule": "0.0.x" }
 */
export async function POST(req: Request) {
  const auth = authorizeAdmin(req);
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
  const { schedule } = (await req.json().catch(() => ({}))) as { schedule?: string };
  if (!schedule || !/^\d+\.\d+\.\d+$/.test(schedule)) return Response.json({ error: "schedule id required, e.g. 0.0.123" }, { status: 400 });
  const key = process.env.APPROVER_KEY;
  if (!key) return Response.json({ error: "APPROVER_KEY is not configured" }, { status: 500 });
  try {
    const cfg = loadMarketConfig();
    const state = marketState((await readTopicEvents(mirrorBaseUrl(cfg.network), cfg.topicId)).map((e) => e.event));
    const pending = state.pendingApprovals.find((p) => p.schedule === schedule);
    if (!pending) return Response.json({ error: "Not pending (already approved, unknown, or the mirror node hasn't caught up yet)." }, { status: 404 });
    const r = await approvePending({ cfg, approverKey: parseKey(key) }, pending);
    return Response.json(r, { status: r.ok ? 200 : 502 });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
