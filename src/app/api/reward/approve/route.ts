import { errorText } from "@/lib/dashboard/error";
import { agentKeysOf, authorizeAdmin } from "@/lib/dashboard/admin";
import { governedMarketFromEnv } from "@/lib/blox/market";
import { loadMarketConfig } from "@/lib/hedera/config";
import { approveReward } from "@/lib/market/rewards";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Admin: approve a pending governed reward (Bloxchain, Sepolia). Body: { "bloxTx": "14" } */
export async function POST(req: Request) {
  const auth = authorizeAdmin(req);
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
  const { bloxTx } = (await req.json().catch(() => ({}))) as { bloxTx?: string };
  if (!bloxTx || !/^\d+$/.test(bloxTx)) return Response.json({ error: "bloxTx required, e.g. 14" }, { status: 400 });
  try {
    const cfg = loadMarketConfig();
    const blox = governedMarketFromEnv(process.env, agentKeysOf(cfg));
    if (!blox) return Response.json({ error: "The governed payout account is not configured (BLOX_RECOVERY)." }, { status: 500 });
    const r = await approveReward({ cfg, blox, bloxTx });
    return Response.json(r, { status: r.ok ? 200 : "refused" in r && r.refused ? 409 : 404 });
  } catch (e) {
    return Response.json({ error: errorText(e) }, { status: 500 });
  }
}
