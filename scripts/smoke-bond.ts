/**
 * Testnet check of the Agent Kit bond path with a tiny amount:
 * 1) the ev agent locks a 0.10 FLEX bond to escrow through transfer_fungible_token (allowed);
 * 2) the same tool aimed at the grid account is blocked by the escrow-only policy;
 * 3) a bond above the owner's cap is blocked;
 * then escrow returns the bond so balances end where they started.
 */
import "dotenv/config";
import { loadMarketConfig } from "../src/lib/hedera/config";
import { clientFor } from "../src/lib/hedera/client";
import { executeTransfer, fromUnits, toUnits } from "../src/lib/hedera/escrow";
import { logEvent } from "../src/lib/hcs/logger";
import { BOND_TOOL, bondAgentApi, lockBond } from "../src/lib/agents/bond";
import { device } from "../src/lib/agents/fleet";

async function main() {
  const cfg = loadMarketConfig();
  const op = clientFor(cfg.network, cfg.operator);
  const agent = cfg.agents.ev;
  const agentC = clientFor(cfg.network, agent);
  const escrowC = clientFor(cfg.network, cfg.escrow);
  const round = `bond-${Math.floor(Date.now() / 1000)}`;
  const escrow = cfg.escrow.accountId.toString();
  const base = {
    agentClient: agentC,
    agentAccountId: agent.accountId.toString(),
    tokenId: cfg.tokenId,
    escrowAccountId: escrow,
    maxBondUnits: toUnits(device("ev").economics.maxBond.toFixed(2)),
    audit: { topicId: cfg.topicId, client: op },
  };
  const amount = toUnits("0.10");

  // 1) allowed
  const ok = await lockBond({ ...base, amountUnits: amount, memo: `flexgrid ${round} bond-lock` });
  console.log("1) bond to escrow:", ok);
  if (!ok.ok) throw new Error("allowed bond failed");
  await logEvent(op, cfg.topicId, { v: 1, t: "escrow", round, agent: "ev.flexgrid.eth", kind: "bond-lock", amount: fromUnits(amount), tx: ok.txId! });

  // 2) wrong recipient, sent straight through the kit
  const { api, policy } = bondAgentApi(base);
  const wrong = JSON.parse(await api.run(BOND_TOOL, { tokenId: cfg.tokenId, transfers: [{ accountId: cfg.grid.accountId.toString(), amount: 0.1 }] }));
  console.log("2) bond to grid:", wrong.raw?.status, "-", policy.lastViolation);
  if (wrong.raw?.status === "SUCCESS") throw new Error("policy did not block wrong recipient");

  // 3) above the owner's cap
  const big = await lockBond({ ...base, amountUnits: base.maxBondUnits + 1n, memo: "should be blocked" });
  console.log("3) bond above cap:", big.ok ? "NOT BLOCKED" : "blocked", "-", big.error);
  if (big.ok) throw new Error("policy did not block oversized bond");

  // Return the bond.
  const back = await executeTransfer(escrowC, cfg.tokenId, { kind: "settle", from: escrow, to: agent.accountId.toString(), units: amount, memo: `flexgrid ${round} bond-return` });
  console.log("bond returned:", back);
  for (const c of [op, agentC, escrowC]) c.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
