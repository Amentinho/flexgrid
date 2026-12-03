import { AccountId, PrivateKey } from "@hiero-ledger/sdk";
import { z } from "zod";

/** A Hedera account the app can sign for. */
export interface HederaSigner {
  accountId: AccountId;
  key: PrivateKey;
}

/**
 * Parse a private key from env. DER-encoded keys (hex starting with 30...) are
 * read with fromStringDer; raw hex is treated as ECDSA (secp256k1), which is the
 * key type every FLEXGRID account uses so the same key also works on Sepolia.
 */
export function parseKey(text: string): PrivateKey {
  const t = text.trim().replace(/^0x/, "");
  if (/^30[0-9a-f]+$/i.test(t) && t.length > 64) return PrivateKey.fromStringDer(t);
  return PrivateKey.fromStringECDSA(t);
}

const agentEntry = z.object({ accountId: z.string(), key: z.string() });
export const agentKeysSchema = z.record(z.string(), agentEntry);
export type AgentKeys = z.infer<typeof agentKeysSchema>;

const env = z.object({
  HEDERA_NETWORK: z.enum(["testnet", "mainnet", "previewnet"]).default("testnet"),
  HEDERA_OPERATOR_ID: z.string().min(1),
  HEDERA_OPERATOR_KEY: z.string().min(1),
  FLEX_TOKEN_ID: z.string().min(1),
  HCS_TOPIC_ID: z.string().min(1),
  ESCROW_ACCOUNT_ID: z.string().min(1),
  ESCROW_KEY: z.string().min(1),
  GRID_ACCOUNT_ID: z.string().min(1),
  GRID_KEY: z.string().min(1),
  AGENT_KEYS_JSON: z.string().min(2),
});

export interface MarketConfig {
  network: "testnet" | "mainnet" | "previewnet";
  operator: HederaSigner;
  tokenId: string;
  topicId: string;
  escrow: HederaSigner;
  grid: HederaSigner;
  agents: Record<string, HederaSigner>;
}

const signer = (id: string, key: string): HederaSigner => ({
  accountId: AccountId.fromString(id),
  key: parseKey(key),
});

/** Read the full market config from process.env. Throws with the missing variable names. */
export function loadMarketConfig(source: NodeJS.ProcessEnv = process.env): MarketConfig {
  const r = env.safeParse(source);
  if (!r.success) {
    const missing = r.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Missing or invalid env vars: ${missing}. Run \`npm run bootstrap\` first.`);
  }
  const e = r.data;
  const agentsRaw = agentKeysSchema.parse(JSON.parse(e.AGENT_KEYS_JSON));
  const agents = Object.fromEntries(
    Object.entries(agentsRaw).map(([name, a]) => [name, signer(a.accountId, a.key)]),
  );
  return {
    network: e.HEDERA_NETWORK,
    operator: signer(e.HEDERA_OPERATOR_ID, e.HEDERA_OPERATOR_KEY),
    tokenId: e.FLEX_TOKEN_ID,
    topicId: e.HCS_TOPIC_ID,
    escrow: signer(e.ESCROW_ACCOUNT_ID, e.ESCROW_KEY),
    grid: signer(e.GRID_ACCOUNT_ID, e.GRID_KEY),
    agents,
  };
}

export function mirrorBaseUrl(network: string): string {
  return `https://${network}.mirrornode.hedera.com/api/v1`;
}
