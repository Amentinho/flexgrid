/**
 * Creates the FLEXGRID testnet setup:
 *   - ECDSA accounts for the grid, the escrow and each load agent (unlimited auto token association)
 *   - the FLEX fungible HTS token (treasury = grid) and a starting FLEX float for each agent's bonds
 *   - the HCS audit topic (submit key = operator, so only the market writes; anyone reads)
 *   - the payout vault: a 2-of-2 key (settlement key + human approver key), so large payouts
 *     only move once the approver signs the scheduled transfer
 *
 * Reads HEDERA_OPERATOR_ID / HEDERA_OPERATOR_KEY from .env. Skips anything already present
 * in .env, so it is safe to re-run. Writes the new values to .env.bootstrap (gitignored);
 * copy them into .env.
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import {
  AccountCreateTransaction,
  AccountId,
  Hbar,
  KeyList,
  PrivateKey,
  TokenCreateTransaction,
  TokenSupplyType,
  TokenType,
  TopicCreateTransaction,
} from "@hiero-ledger/sdk";
import { agentKeysSchema, parseKey, type AgentKeys } from "../src/lib/hedera/config";
import { clientFor } from "../src/lib/hedera/client";
import { executeTransfer, toUnits } from "../src/lib/hedera/escrow";

const AGENTS = ["ev", "heatpump", "boiler", "workshop"] as const;
const HBAR_PER_ACCOUNT = Number(process.env.BOOTSTRAP_HBAR_PER_ACCOUNT ?? "10");
const FLEX_SUPPLY = "1000000.00";
const AGENT_FLOAT = "100.00"; // FLEX each agent starts with, to post bonds

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set in .env`);
  return v;
}

async function main() {
  const network = process.env.HEDERA_NETWORK ?? "testnet";
  const operator = {
    accountId: AccountId.fromString(need("HEDERA_OPERATOR_ID")),
    key: parseKey(need("HEDERA_OPERATOR_KEY")),
  };
  const op = clientFor(network, operator);
  const out: Record<string, string> = {};

  async function createAccount(label: string): Promise<{ id: string; key: PrivateKey }> {
    const key = PrivateKey.generateECDSA();
    const tx = await new AccountCreateTransaction()
      .setECDSAKeyWithAlias(key)
      .setInitialBalance(new Hbar(HBAR_PER_ACCOUNT))
      .setMaxAutomaticTokenAssociations(-1)
      .setAccountMemo(`flexgrid ${label}`)
      .freezeWith(op)
      .sign(key); // the alias key signs too
    const resp = await tx.execute(op);
    const receipt = await resp.getReceipt(op);
    const id = receipt.accountId!.toString();
    console.log(`  ${label.padEnd(9)} ${id}  evm ${key.publicKey.toEvmAddress()}`);
    return { id, key };
  }

  // 1. Accounts
  console.log("Accounts:");
  let grid = process.env.GRID_ACCOUNT_ID && process.env.GRID_KEY
    ? { id: process.env.GRID_ACCOUNT_ID, key: parseKey(process.env.GRID_KEY) }
    : null;
  if (!grid) {
    grid = await createAccount("grid");
    out.GRID_ACCOUNT_ID = grid.id;
    out.GRID_KEY = grid.key.toStringRaw();
  } else console.log(`  grid      ${grid.id} (existing)`);

  if (!process.env.ESCROW_ACCOUNT_ID) {
    const escrow = await createAccount("escrow");
    out.ESCROW_ACCOUNT_ID = escrow.id;
    out.ESCROW_KEY = escrow.key.toStringRaw();
  } else console.log(`  escrow    ${process.env.ESCROW_ACCOUNT_ID} (existing)`);

  const agents: AgentKeys = process.env.AGENT_KEYS_JSON
    ? agentKeysSchema.parse(JSON.parse(process.env.AGENT_KEYS_JSON))
    : {};
  const newAgents: string[] = [];
  for (const name of AGENTS) {
    if (agents[name]) {
      console.log(`  ${name.padEnd(9)} ${agents[name].accountId} (existing)`);
      continue;
    }
    const a = await createAccount(name);
    agents[name] = { accountId: a.id, key: a.key.toStringRaw() };
    newAgents.push(name);
  }
  if (newAgents.length) out.AGENT_KEYS_JSON = JSON.stringify(agents);

  // 2. FLEX token (treasury = grid; no admin key, so the token config is immutable)
  let tokenId = process.env.FLEX_TOKEN_ID;
  if (!tokenId) {
    const tx = await new TokenCreateTransaction()
      .setTokenName("FLEXGRID Flex Credit")
      .setTokenSymbol("FLEX")
      .setTokenType(TokenType.FungibleCommon)
      .setDecimals(2)
      .setInitialSupply(toUnits(FLEX_SUPPLY))
      .setSupplyType(TokenSupplyType.Finite)
      .setMaxSupply(toUnits(FLEX_SUPPLY))
      .setTreasuryAccountId(grid.id)
      .setTokenMemo("FLEXGRID demand-flexibility settlement token (testnet)")
      .freezeWith(op)
      .sign(grid.key);
    const resp = await tx.execute(op);
    tokenId = (await resp.getReceipt(op)).tokenId!.toString();
    out.FLEX_TOKEN_ID = tokenId;
    console.log(`Token FLEX: ${tokenId}`);
  } else console.log(`Token FLEX: ${tokenId} (existing)`);

  // 3. Starting float for new agents (grid -> agent)
  const gridClient = clientFor(network, { accountId: AccountId.fromString(grid.id), key: grid.key });
  for (const name of newAgents) {
    const txId = await executeTransfer(gridClient, tokenId, {
      from: grid.id,
      to: agents[name].accountId,
      units: toUnits(AGENT_FLOAT),
      kind: "float",
      memo: `flexgrid float ${name}`,
    });
    console.log(`  float ${AGENT_FLOAT} FLEX -> ${name}  ${txId}`);
  }

  // 4. HCS audit topic
  if (!process.env.HCS_TOPIC_ID) {
    const resp = await new TopicCreateTransaction()
      .setTopicMemo("flexgrid-audit v1")
      .setSubmitKey(operator.key.publicKey)
      .execute(op);
    const topicId = (await resp.getReceipt(op)).topicId!.toString();
    out.HCS_TOPIC_ID = topicId;
    console.log(`Topic: ${topicId}`);
  } else console.log(`Topic: ${process.env.HCS_TOPIC_ID} (existing)`);

  // 5. Payout vault (2-of-2: settlement = escrow key, approver = a separate key)
  if (!process.env.VAULT_ACCOUNT_ID) {
    const settlement = process.env.ESCROW_KEY ? parseKey(process.env.ESCROW_KEY) : parseKey(out.ESCROW_KEY);
    const approver = process.env.APPROVER_KEY ? parseKey(process.env.APPROVER_KEY) : PrivateKey.generateECDSA();
    const resp = await new AccountCreateTransaction()
      .setKeyWithoutAlias(new KeyList([settlement.publicKey, approver.publicKey], 2))
      .setInitialBalance(new Hbar(1))
      .setMaxAutomaticTokenAssociations(-1)
      .setAccountMemo("flexgrid payout vault (2-of-2)")
      .execute(op);
    out.VAULT_ACCOUNT_ID = (await resp.getReceipt(op)).accountId!.toString();
    if (!process.env.APPROVER_KEY) out.APPROVER_KEY = approver.toStringRaw();
    console.log(`Vault: ${out.VAULT_ACCOUNT_ID} (2-of-2 settlement + approver)`);
  } else console.log(`Vault: ${process.env.VAULT_ACCOUNT_ID} (existing)`);

  const lines = Object.entries(out).map(([k, v]) => `${k}=${k === "AGENT_KEYS_JSON" ? `'${v}'` : v}`);
  if (lines.length) {
    writeFileSync(".env.bootstrap", lines.join("\n") + "\n", { mode: 0o600 });
    console.log(`\nWrote ${lines.length} values to .env.bootstrap — copy them into .env (never commit either file).`);
  } else console.log("\nNothing new to create.");
  op.close();
  gridClient.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
