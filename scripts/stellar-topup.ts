/**
 * Refills the STELLAR demo's testnet money. Safe to run at any time.
 *
 *   npm run stellar:topup            # EURC: returns what the fleet accounts were paid to the operator
 *   npm run stellar:topup -- --xlm   # and adds one Friendbot grant of XLM to the operator
 *
 * New EURC comes from https://faucet.circle.com (Stellar testnet), sent to the operator.
 */
import { Keypair, Operation, TransactionBuilder, BASE_FEE } from "@stellar/stellar-sdk";
import { config as dotenv } from "dotenv";
import { invoke, read, sc, server, submit } from "../src/lib/stellar/chain";
import { loadStellarConfig, PASSPHRASE } from "../src/lib/stellar/config";
import { formatToken } from "../src/lib/stellar/money";

dotenv({ path: process.env.STELLAR_ENV_FILE || ".env", quiet: true });
const cfg = loadStellarConfig();
const s = server(cfg.rpcUrl);
const operator = Keypair.fromSecret(cfg.operatorKey).publicKey();
const balance = async (who: string) => (await read(s, operator, cfg.tokenId, "balance", [sc.address(who)])) as bigint;

for (const name of ["EV", "HEATPUMP", "BOILER", "WORKSHOP"]) {
  const secret = process.env[`STELLAR_AGENT_${name}_KEY`];
  if (!secret) continue;
  const agent = Keypair.fromSecret(secret);
  const held = await balance(agent.publicKey());
  if (held === 0n) continue;
  await invoke(s, agent, cfg.tokenId, "transfer", [sc.address(agent.publicKey()), sc.address(operator), sc.i128(held)]);
  console.log(`${name.toLowerCase()} returned ${formatToken(held, 2)} ${cfg.tokenCode}`);
}

if (process.argv.includes("--xlm")) {
  // Friendbot funds new accounts, so fund a throwaway one and merge it into the operator.
  const temp = Keypair.random();
  const res = await fetch(`https://friendbot.stellar.org/?addr=${temp.publicKey()}`);
  if (!res.ok) throw new Error(`Friendbot refused (${res.status})`);
  const tx = new TransactionBuilder(await s.getAccount(temp.publicKey()), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(Operation.accountMerge({ destination: operator }))
    .setTimeout(60)
    .build();
  tx.sign(temp);
  await submit(s, tx, "account merge");
  console.log("Added one Friendbot grant of XLM to the operator");
}

const xlm = Number((await s.getAccountEntry(operator)).balance) / 1e7;
console.log(`Operator: ${formatToken(await balance(operator), 2)} ${cfg.tokenCode}, ${Math.round(xlm)} XLM`);
