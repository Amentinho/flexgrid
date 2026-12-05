/**
 * Phase 2: the grid's governed payout account on Sepolia (Bloxchain BasicAccount, official factory).
 * Idempotent. Run: npm run blox:setup            (add --smoke to prove one allowed and one rejected payout)
 *
 *  1. funds the broadcaster (settlement key) and the grid agent with a little Sepolia ETH for gas;
 *  2. mints the account: owner = market operator, broadcaster = settlement, recovery = BLOX_RECOVERY,
 *     time lock 1 day;
 *  3. registers flexgridReward(bytes32) as a guarded function;
 *  4. creates the FLEXGRID_PAYOUT_AGENT role for the grid agent (may request rewards, nothing else) and
 *     lets the owner sign / the broadcaster submit approvals;
 *  5. allowlists, as reward targets, exactly the load agents in the ENS fleet;
 *  6. tops the account up with Sepolia ETH for rewards.
 */
import "dotenv/config";
import { explainError } from "@bloxchain/sdk";
import { formatEther, getAddress, parseEther, type Address } from "viem";
import { readFleet } from "../src/lib/ens/chain";
import { allowedRecipients, approvePayout, configureRoles, mintAccount, registerRewardFunction, recordRejectedPayout, requestPayout, syncAllowlist } from "../src/lib/blox/governed";
import { governedFromEnv } from "../src/lib/blox/env";

const BUDGET = parseEther("0.01");

async function main() {
  const g = governedFromEnv();
  if (!g) throw new Error("Set BLOX_RECOVERY (your own wallet address) in .env; ENS_OWNER_KEY, ESCROW_KEY and GRID_KEY are needed too.");
  const { c, recovery } = g;
  const parent = process.env.ENS_PARENT_NAME || "flexgrid.eth";
  console.log(`owner ${c.owner.account.address} · broadcaster ${c.broadcaster.account.address} · grid agent ${c.requester.account.address} · recovery ${recovery}`);

  const fund = async (to: Address, min: bigint, amount: bigint, what: string) => {
    const bal = await c.pub.getBalance({ address: to });
    if (bal >= min) return console.log(`${what} ${to}: ${formatEther(bal)} ETH`);
    const hash = await c.owner.sendTransaction({ to, value: amount });
    const r = await c.pub.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`funding ${to} reverted`);
    console.log(`${what} ${to}: funded ${formatEther(amount)} ETH`);
  };
  await fund(c.broadcaster.account.address, parseEther("0.001"), parseEther("0.003"), "broadcaster");
  await fund(c.requester.account.address, parseEther("0.001"), parseEther("0.003"), "grid agent");

  const acct = await mintAccount(c, recovery);
  console.log(`governed account ${acct.address}${acct.tx ? ` minted (${acct.tx})` : " (exists)"}`);

  const reg = await registerRewardFunction(c, acct.address);
  console.log(reg ? `flexgridReward(bytes32) registered (${reg})` : "reward function already registered");
  await configureRoles(c, acct.address, console.log);
  console.log("roles configured");

  const fleet = await readFleet(c.pub, parent);
  const loads = fleet.filter((f) => f.role === "load" && f.address);
  const sync = await syncAllowlist(c, acct.address, loads.map((f) => getAddress(f.address!) as Address));
  console.log(sync.tx ? `allowlist synced to the ENS fleet: +${sync.added.length} −${sync.removed.length} (${sync.tx})` : "allowlist already matches the ENS fleet");
  console.log(`allowed recipients: ${loads.map((f) => f.label).join(", ")}`);

  await fund(acct.address, parseEther("0.002"), BUDGET, "reward budget");

  if (!process.argv.includes("--smoke")) return;
  const ev = getAddress(loads.find((f) => f.label === "ev")!.address!) as Address;
  const before = await c.pub.getBalance({ address: ev });
  const req = await requestPayout(c, acct.address, ev, g.rewardWeiPerKWh * 10n, "smoke-test");
  console.log(`grid agent requested a reward to ev: pending Bloxchain tx ${req.txId} (${req.tx})`);
  const appr = await approvePayout(c, acct.address, req.txId);
  console.log(`owner approved; executed (${appr}); ev received ${formatEther((await c.pub.getBalance({ address: ev })) - before)} ETH`);
  const outsider = "0x000000000000000000000000000000000000dEaD" as Address;
  try {
    await requestPayout(c, acct.address, outsider, g.rewardWeiPerKWh, "smoke-test");
    console.log("UNEXPECTED: a reward to an address outside the fleet was accepted");
  } catch (e) {
    const why = explainError(e);
    console.log(`reward to ${outsider} rejected by the contract: ${why.errorName} ${JSON.stringify(why.args, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`);
    const proof = await recordRejectedPayout(c, acct.address, outsider, g.rewardWeiPerKWh, "smoke-test");
    console.log(`sent anyway so the refusal is on-chain: reverted tx https://sepolia.etherscan.io/tx/${proof}`);
  }
  console.log(`allowlist: ${(await allowedRecipients(c, acct.address)).join(", ")}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
