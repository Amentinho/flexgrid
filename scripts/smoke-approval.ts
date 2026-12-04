/**
 * Testnet check of human approval for large payouts, with tiny amounts:
 * a "large" round is locked in the 2-of-2 vault, the settlement service schedules the payout,
 * the vault refuses a direct transfer without the approver, then the approver signs and the
 * scheduled payout executes. Every step is logged to HCS.
 */
import "dotenv/config";
import { loadMarketConfig, parseKey } from "../src/lib/hedera/config";
import { clientFor } from "../src/lib/hedera/client";
import { bondFor, executeTransfer, fromUnits, planLocks, planSettlement, toUnits } from "../src/lib/hedera/escrow";
import { approveRelease, scheduleRelease, scheduleState } from "../src/lib/hedera/schedule";
import { logEvent } from "../src/lib/hcs/logger";
import { lockBond } from "../src/lib/agents/bond";

const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} missing in .env — run npm run bootstrap`);
  return v;
};

async function main() {
  const cfg = loadMarketConfig();
  const vault = need("VAULT_ACCOUNT_ID");
  const approverKey = parseKey(need("APPROVER_KEY"));
  const op = clientFor(cfg.network, cfg.operator);
  const gridC = clientFor(cfg.network, cfg.grid);
  const escrowC = clientFor(cfg.network, cfg.escrow); // settlement service: holds the vault's first key
  const agent = cfg.agents.ev;
  const agentC = clientFor(cfg.network, agent);
  const round = `approval-${Math.floor(Date.now() / 1000)}`;
  const ens = "ev.flexgrid.eth";
  const log = (e: Parameters<typeof logEvent>[2]) => logEvent(op, cfg.topicId, e);

  const price = toUnits("0.50");
  const parties = { grid: cfg.grid.accountId.toString(), escrow: cfg.escrow.accountId.toString(), agent: agent.accountId.toString(), vault };

  // Lock payment (grid) and bond (agent, through the Agent Kit) in the vault.
  const [payLock, bondLock] = planLocks(parties, round, price, vault);
  const payTx = await executeTransfer(gridC, cfg.tokenId, payLock);
  await log({ v: 1, t: "escrow", round, agent: ens, kind: "payment-lock", amount: fromUnits(price), tx: payTx });
  const bond = await lockBond({ agentClient: agentC, agentAccountId: parties.agent, tokenId: cfg.tokenId, escrowAccountId: vault, maxBondUnits: toUnits("5.00"), amountUnits: bondLock.units, memo: bondLock.memo });
  if (!bond.ok) throw new Error(`bond lock failed: ${bond.error}`);
  await log({ v: 1, t: "escrow", round, agent: ens, kind: "bond-lock", amount: fromUnits(bondLock.units), tx: bond.txId! });
  console.log(`locked in vault: pay ${payTx}  bond ${bond.txId}`);

  // Verified delivery -> payout from the vault.
  const release = planSettlement(parties, round, price, true, vault);

  // The settlement key alone cannot move vault funds.
  try {
    await executeTransfer(escrowC, cfg.tokenId, release);
    throw new Error("vault paid out without the approver!");
  } catch (e) {
    const msg = String((e as Error).message);
    if (msg.includes("without the approver")) throw e;
    console.log("direct transfer from vault without approver: refused -", msg.match(/INVALID_SIGNATURE|[A-Z_]{6,}/)?.[0] ?? msg);
  }

  const pending = await scheduleRelease(escrowC, cfg.tokenId, release, cfg.escrow.key);
  await log({ v: 1, t: "approval", round, agent: ens, amount: fromUnits(release.units), state: "required" });
  const before = await scheduleState(escrowC, pending.scheduleId);
  console.log(`scheduled ${pending.scheduleId} (executed: ${before.executed}, expires ${before.expiresAt?.toISOString()})`);

  const approved = await approveRelease(escrowC, pending.scheduleId, approverKey);
  console.log("approver signed:", approved);
  if (!approved.executed || approved.innerStatus !== "SUCCESS") throw new Error("payout did not execute");
  await log({ v: 1, t: "approval", round, agent: ens, amount: fromUnits(release.units), state: "approved" });
  await log({ v: 1, t: "settle", round, agent: ens, paid: fromUnits(price), bondReturned: fromUnits(bondFor(price)), tx: pending.scheduledTxId });
  console.log(`HashScan: https://hashscan.io/${cfg.network}/schedule/${pending.scheduleId}`);
  for (const c of [op, gridC, escrowC, agentC]) c.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
