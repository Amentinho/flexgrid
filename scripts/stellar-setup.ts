/**
 * STELLAR testnet setup, safe to run again: creates any missing keys in .env, funds them with Friendbot, lets the
 * operator and fleet accounts hold the token, and deploys FlexEscrow if STELLAR_CONTRACT_ID is empty.
 *
 *   npm run stellar:setup                 # pays in Circle's testnet EURC
 *   npm run stellar:setup -- --test-token # issues its own test token (TEUR) instead
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { Address, Asset, BASE_FEE, Keypair, Operation, TransactionBuilder, hash, scValToNative, type xdr } from "@stellar/stellar-sdk";
import { config as dotenv } from "dotenv";
import { invoke, sc, server, submit } from "../src/lib/stellar/chain";
import { EURC_TOKEN, PASSPHRASE, RPC_URL } from "../src/lib/stellar/config";
import { escrowReader } from "../src/lib/stellar/escrow";
import { meterPublicKey } from "../src/lib/stellar/meter";

/** STELLAR_ENV_FILE points a trial deployment at its own keys, away from .env. */
const envFile = process.env.STELLAR_ENV_FILE || ".env";
dotenv({ path: envFile, quiet: true });
const testToken = process.argv.includes("--test-token");
const s = server(process.env.STELLAR_RPC_URL || RPC_URL);

/** Keep a value in .env (added once, never overwritten) and in this process. */
function keep(name: string, value: () => string): string {
  if (process.env[name]) return process.env[name]!;
  const v = value();
  const text = existsSync(envFile) ? readFileSync(envFile, "utf8") : "";
  appendFileSync(envFile, `${text && !text.endsWith("\n") ? "\n" : ""}${name}=${v}\n`);
  process.env[name] = v;
  return v;
}

async function account(name: string): Promise<Keypair> {
  const k = Keypair.fromSecret(keep(name, () => Keypair.random().secret()));
  if (!(await s.getAccount(k.publicKey()).then(() => true, () => false))) {
    const res = await fetch(`https://friendbot.stellar.org/?addr=${k.publicKey()}`);
    if (!res.ok) throw new Error(`Friendbot could not fund ${name} (${res.status})`);
  }
  return k;
}

async function send(signer: Keypair, op: xdr.Operation, label: string, soroban = false) {
  let tx = new TransactionBuilder(await s.getAccount(signer.publicKey()), { fee: BASE_FEE, networkPassphrase: PASSPHRASE }).addOperation(op).setTimeout(60).build();
  if (soroban) tx = await s.prepareTransaction(tx);
  tx.sign(signer);
  const sent = await submit(s, tx, label);
  return { ...sent, value: soroban ? (await s.getTransaction(sent.hash)) : undefined };
}

const operator = await account("STELLAR_OPERATOR_KEY");
const verifier = await account("STELLAR_VERIFIER_KEY");
await account("STELLAR_SPONSOR_KEY");
/** The SIMULATED meters' keys are derived from this; the server that runs rounds holds it. */
const meterSecret = keep("STELLAR_METER_SECRET", () => randomBytes(32).toString("hex"));

let asset: Asset;
if (testToken) {
  const issuer = await account("STELLAR_ISSUER_KEY");
  asset = new Asset("TEUR", issuer.publicKey());
  keep("STELLAR_TOKEN_ID", () => asset.contractId(PASSPHRASE));
  keep("STELLAR_TOKEN_CODE", () => "TEUR");
} else {
  asset = new Asset("EURC", "GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO");
}

for (const label of ["ev", "heatpump", "boiler", "workshop"]) {
  const k = await account(`STELLAR_AGENT_${label.toUpperCase()}_KEY`);
  keep(`STELLAR_AGENT_${label.toUpperCase()}`, () => k.publicKey());
  await send(k, Operation.changeTrust({ asset }), `${label} trustline`);
}
await send(operator, Operation.changeTrust({ asset }), "operator trustline");
if (testToken) {
  const issuer = Keypair.fromSecret(process.env.STELLAR_ISSUER_KEY!);
  await send(issuer, Operation.payment({ destination: operator.publicKey(), asset, amount: "1000" }), "mint test token");
  await send(operator, Operation.createStellarAssetContract({ asset }), "token contract", true).catch(() => {}); // already exists
}

if (!process.env.STELLAR_CONTRACT_ID) {
  const wasm = readFileSync("stellar/artifacts/flex_escrow.wasm");
  await send(operator, Operation.uploadContractWasm({ wasm }), "upload contract code", true);
  const made = await send(
    operator,
    Operation.createCustomContract({
      address: new Address(operator.publicKey()),
      wasmHash: hash(wasm),
      salt: randomBytes(32),
      constructorArgs: [new Address(operator.publicKey()).toScVal(), new Address(verifier.publicKey()).toScVal()],
    }),
    "deploy contract",
    true,
  );
  const result = made.value as { returnValue?: xdr.ScVal };
  keep("STELLAR_CONTRACT_ID", () => scValToNative(result.returnValue!) as string);
  console.log(`Contract deployed: https://lab.stellar.org/r/testnet/contract/${process.env.STELLAR_CONTRACT_ID}  (tx ${made.hash})`);
}

// Winners must be registered. The fleet's own accounts are; households are added when they create a wallet.
const escrow = escrowReader(s, operator.publicKey(), process.env.STELLAR_CONTRACT_ID!);
for (const label of ["ev", "heatpump", "boiler", "workshop"]) {
  const holder = process.env[`STELLAR_AGENT_${label.toUpperCase()}`]!;
  if (!(await escrow.account(holder))) await invoke(s, operator, process.env.STELLAR_CONTRACT_ID!, "register", [sc.address(holder), sc.symbol(label), sc.bytes(meterPublicKey(meterSecret, holder))]);
}

console.log(`Contract   ${process.env.STELLAR_CONTRACT_ID}
Token      ${testToken ? "TEUR (test token)" : "EURC"}  ${process.env.STELLAR_TOKEN_ID || EURC_TOKEN}
Operator   ${operator.publicKey()}${testToken ? "" : "   <- send testnet EURC here: https://faucet.circle.com (Stellar testnet)"}`);
