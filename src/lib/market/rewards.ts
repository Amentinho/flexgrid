import { OUTSIDER } from "../blox/market";
import type { GovernedMarket } from "../blox/market";
import { logEvent } from "../hcs/logger";
import { readTopicEvents } from "../hcs/mirror";
import { clientFor } from "../hedera/client";
import { mirrorBaseUrl, type MarketConfig } from "../hedera/config";
import { marketState } from "./state";

async function logWith(cfg: MarketConfig, e: Parameters<typeof logEvent>[2]) {
  const op = clientFor(cfg.network, cfg.operator);
  try {
    await logEvent(op, cfg.topicId, e);
  } finally {
    op.close();
  }
}

/** Human approval of a pending governed reward: owner signs, broadcaster submits, the payout executes. */
export async function approveReward(d: { cfg: MarketConfig; blox: GovernedMarket; bloxTx: string }) {
  const state = marketState((await readTopicEvents(mirrorBaseUrl(d.cfg.network), d.cfg.topicId)).map((e) => e.event));
  const account = (await d.blox.account()).toLowerCase();
  const pending = state.pendingRewards.find((r) => r.bloxTx === d.bloxTx && r.account.toLowerCase() === account);
  if (!pending) return { ok: false as const, error: "Not pending (already approved, unknown, or the mirror node hasn't caught up yet)." };
  // A pruned agent left the allowlist, so the account would refuse to pay it: say so instead of sending.
  const lbl = pending.agent.split(".")[0];
  const allowed = await d.blox.allowed();
  if (!allowed.includes(lbl)) return { ok: false as const, refused: true, error: `${lbl} is not on the allowlist (pruned), so the governed account will not pay it. Readmit it to release its rewards.` };
  const tx = await d.blox.approve(d.bloxTx);
  await logWith(d.cfg, { ...pending, state: "approved", tx });
  return { ok: true as const, tx, agent: pending.agent, wei: pending.wei };
}

/**
 * Shows the guard working: the grid agent asks the governed account to reward an agent that is NOT on its
 * allowlist (a pruned agent). The contract refuses it; the request is then sent anyway so the revert is mined
 * on Sepolia (a tx anyone can open), and the refusal is logged to HCS with that tx.
 * Refuses to run for an allowed agent, so it never creates a real pending payout.
 */
export async function guardTest(d: { cfg: MarketConfig; blox: GovernedMarket; ensParent: string; label: string; now?: Date }) {
  const allowed = await d.blox.allowed();
  if (allowed.includes(d.label)) return { ok: false as const, error: `${d.label} is on the allowlist; the test only targets agents outside the fleet.` };
  const wei = d.blox.rewardWei(1);
  const round = `guard-test-${Math.floor((d.now ?? new Date()).getTime() / 1000)}`;
  const r = await d.blox.request(d.label, wei, round, { proveRefusal: true });
  const account = await d.blox.account();
  const agent = d.label === OUTSIDER ? OUTSIDER : `${d.label}.${d.ensParent}`;
  if (r.ok) {
    await logWith(d.cfg, { v: 1, round, t: "reward", agent, state: "requested", wei: wei.toString(), account, bloxTx: r.bloxTx, tx: r.tx });
    return { ok: false as const, error: `UNEXPECTED: the contract accepted a reward to ${d.label} (tx ${r.bloxTx})` };
  }
  await logWith(d.cfg, { v: 1, round, t: "reward", agent, state: "rejected", wei: wei.toString(), account, tx: r.tx, reason: r.reason.slice(0, 200) });
  return { ok: true as const, rejected: true, reason: r.reason, agent, tx: r.tx };
}
