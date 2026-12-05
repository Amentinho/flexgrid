/**
 * Deploy and configure the FlexEscrow smart contract on Hedera testnet. Idempotent.
 * Run: npm run escrow:setup            (add --smoke to open and settle one tiny position for real)
 *
 *  1. deploys contracts/FlexEscrow.json (settler = escrow key, approver = market operator, threshold = APPROVAL_THRESHOLD_FLEX)
 *     unless ESCROW_CONTRACT_ID is already set, and writes ESCROW_CONTRACT_ID to .env;
 *  2. associates the contract with FLEX (contract call by the settler);
 *  3. the grid grants the contract a standing FLEX allowance, so it can pull each round's payment.
 */
import "dotenv/config";
import { appendFileSync, readFileSync } from "node:fs";
import { approveBond } from "../src/lib/agents/bond";
import { clientFor } from "../src/lib/hedera/client";
import { loadMarketConfig, mirrorBaseUrl } from "../src/lib/hedera/config";
import { fromUnits, toUnits } from "../src/lib/hedera/escrow";
import { approveGridAllowance, callEscrow, callerAddresses, deployEscrow, escrowContract, GAS, mainEvmAddress } from "../src/lib/hedera/flex-escrow";

const GRID_ALLOWANCE = toUnits("100000.00");

async function main() {
  const cfg = loadMarketConfig();
  const op = clientFor(cfg.network, cfg.operator);
  const escrowC = clientFor(cfg.network, cfg.escrow);
  const gridC = clientFor(cfg.network, cfg.grid);
  const mirror = mirrorBaseUrl(cfg.network);
  try {
    let id = process.env.ESCROW_CONTRACT_ID;
    if (!id) {
      const threshold = toUnits(process.env.APPROVAL_THRESHOLD_FLEX ?? "1");
      const d = await deployEscrow(cfg.operator.key, {
        tokenId: cfg.tokenId,
        grid: await mainEvmAddress(mirror, cfg.grid.accountId.toString()),
        settlers: callerAddresses(cfg.escrow.accountId.toString(), cfg.escrow.key),
        approvers: callerAddresses(cfg.operator.accountId.toString(), cfg.operator.key),
        approvalThresholdUnits: threshold,
      }, { rpcUrl: process.env.HEDERA_RPC_URL, mirror });
      id = d.contractId;
      console.log(`deployed FlexEscrow ${id} = ${d.evmAddress} (approval above ${fromUnits(threshold)} FLEX)  ${d.tx}`);
      if (!/^ESCROW_CONTRACT_ID=/m.test(readFileSync(".env", "utf8"))) appendFileSync(".env", `\n# FlexEscrow smart contract on Hedera (npm run escrow:setup)\nESCROW_CONTRACT_ID=${id}\n`);
      console.log("ESCROW_CONTRACT_ID written to .env");
      await new Promise((r) => setTimeout(r, 6000)); // let the mirror node see the new contract
    } else console.log(`FlexEscrow ${id} already deployed`);

    const tokens = (await fetch(`${mirror}/accounts/${id}/tokens?token.id=${cfg.tokenId}`).then((r) => r.json())) as { tokens?: unknown[] };
    if (tokens.tokens?.length) console.log("contract already associated with FLEX");
    else console.log(`associated with FLEX  ${(await callEscrow(escrowC, id, "associate", [], GAS.associate)).tx}`);

    console.log(`grid allowance ${fromUnits(GRID_ALLOWANCE)} FLEX to the contract  ${await approveGridAllowance(gridC, { tokenId: cfg.tokenId, grid: cfg.grid.accountId.toString(), contractId: id, units: GRID_ALLOWANCE })}`);

    if (!process.argv.includes("--smoke")) return;
    const label = "ev";
    const agent = cfg.agents[label];
    const agentC = clientFor(cfg.network, agent);
    const round = `smoke-${Math.floor(Date.now() / 1000)}`;
    const ec = escrowContract(id, escrowC, op, mirror);
    try {
      const bal = async () => {
        const r = (await fetch(`${mirror}/accounts/${agent.accountId}/tokens?token.id=${cfg.tokenId}`).then((x) => x.json())) as { tokens?: { balance: number }[] };
        return BigInt(r.tokens?.[0]?.balance ?? 0);
      };
      const allow = await approveBond({ agentClient: agentC, agentAccountId: agent.accountId.toString(), tokenId: cfg.tokenId, contractId: id, maxBondUnits: 100n, amountUnits: 1n, memo: `${round} bond` });
      if (!allow.ok) throw new Error(`bond allowance failed: ${allow.error}`);
      console.log(`${label} authorised the contract to take a 0.01 FLEX bond (Agent Kit)  ${allow.txId}`);
      const blocked = await approveBond({ agentClient: agentC, agentAccountId: agent.accountId.toString(), tokenId: cfg.tokenId, contractId: id, maxBondUnits: 100n, amountUnits: 500n, memo: `${round} too big` });
      console.log(`a 5.00 FLEX allowance was ${blocked.ok ? "UNEXPECTEDLY allowed" : `blocked by the policy: ${blocked.error}`}`);
      const before = await bal();
      console.log(`opened  ${await ec.open(round, agent.accountId.toString(), 5n, 1n)}`);
      const s = await ec.settle(round, agent.accountId.toString(), 1, 0.95);
      console.log(`settled: verified=${s.verified}  ${s.tx}`);
      await new Promise((r) => setTimeout(r, 6000));
      console.log(`${label} balance change: ${fromUnits((await bal()) - before)} FLEX (expected +0.05: the payment; the bond came back)`);
      try {
        await callEscrow(agentC, id, "settle", [`0x${"00".repeat(32)}`, `0x${"00".repeat(20)}`, 1n, 1n], GAS.settle);
        console.log("UNEXPECTED: an agent could call settle");
      } catch (e) {
        console.log(`an agent calling settle is refused by the contract: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
      }
    } finally {
      agentC.close();
    }
  } finally {
    op.close();
    escrowC.close();
    gridC.close();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
