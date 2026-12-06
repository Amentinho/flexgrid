import { errorText } from "@/lib/dashboard/error";
import { agentKeysOf, authorizeAdmin } from "@/lib/dashboard/admin";
import { governedMarketFromEnv, OUTSIDER } from "@/lib/blox/market";
import { loadMarketConfig } from "@/lib/hedera/config";
import { guardTest } from "@/lib/market/rewards";
import { checkPublic } from "@/lib/dashboard/public";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Admin or open demo (rate-limited): the grid agent tries to reward an agent outside the fleet; the contract should refuse. Body: { "agent": "workshop" } or { "agent": "outsider" } (a fixed address outside the fleet) */
export async function POST(req: Request) {
  const auth = authorizeAdmin(req);
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
  const { agent } = (await req.json().catch(() => ({}))) as { agent?: string };
  try {
    const cfg = loadMarketConfig();
    if (!agent || (!cfg.agents[agent] && agent !== OUTSIDER)) return Response.json({ error: `agent label required, e.g. workshop or ${OUTSIDER}` }, { status: 400 });
    if (auth.public) {
      const gate = await checkPublic(cfg, "guard");
      if (!gate.ok) return Response.json({ error: gate.error }, { status: 429, headers: { "Retry-After": String(gate.retryAfterS) } });
    }
    const blox = governedMarketFromEnv(process.env, agentKeysOf(cfg));
    if (!blox) return Response.json({ error: "The governed payout account is not configured (BLOX_RECOVERY)." }, { status: 500 });
    const r = await guardTest({ cfg, blox, ensParent: process.env.ENS_PARENT_NAME || "flexgrid.eth", label: agent });
    return Response.json(r, { status: r.ok ? 200 : 409 });
  } catch (e) {
    return Response.json({ error: errorText(e) }, { status: 500 });
  }
}
