import { authorizeAdmin } from "@/lib/dashboard/admin";
import { governedMarketFromEnv } from "@/lib/blox/market";
import { ensMarketFromEnv } from "@/lib/ens/market";
import { loadMarketConfig } from "@/lib/hedera/config";
import { readmitAgent } from "@/lib/market/readmit";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Admin: let a pruned agent back in. Re-issues its ENS subname and logs `readmit` to HCS.
 * Body: { "agent": "workshop" }
 */
export async function POST(req: Request) {
  const auth = authorizeAdmin(req);
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
  const { agent } = (await req.json().catch(() => ({}))) as { agent?: string };
  try {
    const cfg = loadMarketConfig();
    if (!agent || !cfg.agents[agent]) return Response.json({ error: "agent label required, e.g. workshop" }, { status: 400 });
    const keys = Object.fromEntries(Object.entries(cfg.agents).map(([l, a]) => [l, a.key.toStringRaw()]));
    const ens = ensMarketFromEnv(process.env, keys);
    const blox = governedMarketFromEnv(process.env, keys);
    const lines: string[] = [];
    const r = await readmitAgent({ cfg, ens, blox, ensParent: process.env.ENS_PARENT_NAME || "flexgrid.eth", label: agent, reason: "readmitted from the dashboard", say: (l) => lines.push(l) });
    return Response.json({ ...r, log: lines });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
