import { authorizeAdmin } from "@/lib/dashboard/admin";
import { loadMarketConfig, mirrorBaseUrl, parseKey } from "@/lib/hedera/config";
import { readTopicEvents } from "@/lib/hcs/mirror";
import { approvePending } from "@/lib/market/round";
import { marketState } from "@/lib/market/state";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The human approval of a large payout.
 *  - Vault mode: signs the pending Hedera schedule with the approver key (completes the 2-of-2 vault signature).
 *    Body: { "schedule": "0.0.x" }
 *  - Escrow-contract mode: the approver account calls approve() on the FlexEscrow contract.
 *    Body: { "contract": "0.0.x", "round": "r-…", "agent": "ev.flexgrid.eth" }
 */
export async function POST(req: Request) {
  const auth = authorizeAdmin(req);
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
  const b = (await req.json().catch(() => ({}))) as { schedule?: string; contract?: string; round?: string; agent?: string };
  const id = /^\d+\.\d+\.\d+$/;
  const bySchedule = b.schedule && id.test(b.schedule);
  const byContract = b.contract && id.test(b.contract) && b.round && b.agent;
  if (!bySchedule && !byContract) return Response.json({ error: "schedule id, or contract + round + agent, required" }, { status: 400 });
  const key = process.env.APPROVER_KEY;
  if (bySchedule && !key) return Response.json({ error: "APPROVER_KEY is not configured" }, { status: 500 });
  try {
    const cfg = loadMarketConfig();
    const state = marketState((await readTopicEvents(mirrorBaseUrl(cfg.network), cfg.topicId)).map((e) => e.event));
    const pending = state.pendingApprovals.find((p) => (bySchedule ? p.schedule === b.schedule : p.contract === b.contract && p.round === b.round && p.agent === b.agent));
    if (!pending) return Response.json({ error: "Not pending (already approved, unknown, or the mirror node hasn't caught up yet)." }, { status: 404 });
    const r = await approvePending({ cfg, approverKey: key ? parseKey(key) : undefined }, pending);
    return Response.json(r, { status: r.ok ? 200 : 502 });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
