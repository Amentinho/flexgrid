import { timingSafeEqual } from "node:crypto";
import { claudeBidder } from "../agents/llm";
import { governedMarketFromEnv } from "../blox/market";
import { ensMarketFromEnv } from "../ens/market";
import { loadMarketConfig, parseKey } from "../hedera/config";
import { toUnits } from "../hedera/escrow";
import type { RoundDeps } from "../market/round";

/**
 * Who may trigger write actions (run a round, approve a payout) from the dashboard.
 *  - Local development on localhost: allowed without a token.
 *  - With the right ADMIN_TOKEN (sent as `x-admin-token`): allowed, no limits.
 *  - Public deployment with PUBLIC_DEMO=on: anyone, as a `public` caller; the routes then apply the
 *    rate limits in `public.ts` (read from the HCS log, so they hold across serverless instances).
 *  - Otherwise the public site is read-only.
 */
export function authorizeAdmin(
  req: { headers: Headers; url: string },
  env: NodeJS.ProcessEnv = process.env,
): { ok: true; public?: boolean } | { ok: false; status: number; error: string } {
  const host = new URL(req.url).hostname;
  const local = env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);
  if (local) return { ok: true };
  const expected = env.ADMIN_TOKEN;
  const given = req.headers.get("x-admin-token") ?? "";
  if (expected && given) {
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    if (a.length === b.length && timingSafeEqual(a, b)) return { ok: true };
  }
  if (env.PUBLIC_DEMO === "on") return { ok: true, public: true };
  if (!expected) return { ok: false, status: 403, error: "This deployment is read-only (no ADMIN_TOKEN configured)." };
  return { ok: false, status: 401, error: "Admin token missing or wrong." };
}

/** The same round settings `npm run round` uses, built from env. Shared by the script and the API. */
export function roundDepsFromEnv(env: NodeJS.ProcessEnv, opts: { force?: boolean; autoApprove?: boolean; ens?: boolean; blox?: boolean; ownerEvents?: string[]; say?: (l: string) => void } = {}): RoundDeps {
  const cfg = loadMarketConfig(env);
  const agentKeys = agentKeysOf(cfg);
  return {
    cfg,
    ensParent: env.ENS_PARENT_NAME || "flexgrid.eth",
    region: env.GRID_REGION === "GB" ? "GB" : "ES",
    seed: env.SIM_SEED ?? "42",
    prng: env.SIM_PRNG !== "off",
    ownerEvents: opts.ownerEvents,
    thresholdUnits: toUnits(env.APPROVAL_THRESHOLD_FLEX ?? "1"),
    vault: env.VAULT_ACCOUNT_ID || undefined,
    escrowContractId: env.ESCROW_CONTRACT_ID || undefined,
    approverKey: env.APPROVER_KEY ? parseKey(env.APPROVER_KEY) : undefined,
    autoApprove: opts.autoApprove ?? false,
    forceNeed: opts.force ?? false,
    llm: claudeBidder(),
    ens: opts.ens === false ? undefined : ensMarketFromEnv(env, agentKeys),
    blox: opts.blox === false ? undefined : governedMarketFromEnv(env, agentKeys),
    say: opts.say,
  };
}

/** Raw agent keys by label (the same key is the agent's Hedera and Sepolia identity). */
export function agentKeysOf(cfg: ReturnType<typeof loadMarketConfig>): Record<string, string> {
  return Object.fromEntries(Object.entries(cfg.agents).map(([l, a]) => [l, a.key.toStringRaw()]));
}
