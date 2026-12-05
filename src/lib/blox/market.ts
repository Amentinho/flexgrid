import { explainError } from "@bloxchain/sdk";
import { getAddress, keccak256, toHex, type Address } from "viem";
import { evmAddressOf } from "../ens/chain";
import { governedFromEnv, type Governed } from "./env";
import { allowedRecipients, approvePayout, recordRejectedPayout, requestPayout, syncAllowlist } from "./governed";

/**
 * What a market round needs from the governed payout account, behind a small interface so rounds stay
 * testable. Agents are addressed by label; their Sepolia address is the one their own key controls
 * (the same address that owns their ENS name).
 */
/**
 * A fixed address that is not an agent and never on the allowlist, so the guard test can show the contract's
 * refusal at any time (not only after an agent is pruned). Derived from a public phrase; nobody holds its key.
 */
export const OUTSIDER = "outsider";
export const OUTSIDER_ADDRESS = getAddress(`0x${keccak256(toHex("FLEXGRID: an address outside the fleet")).slice(-40)}`) as Address;

export interface GovernedMarket {
  account(): Promise<string>;
  rewardWei(deliveredKWh: number): bigint;
  /** Grid agent requests a reward. Resolves `{ ok: false, reason }` when the contract refuses it. */
  /** With `proveRefusal`, a refused request is also sent on-chain so the revert has a Sepolia tx hash (`tx`). */
  request(label: string, wei: bigint, round: string, opts?: { proveRefusal?: boolean }): Promise<{ ok: true; bloxTx: string; tx: string } | { ok: false; reason: string; tx?: string }>;
  /** Human approval (owner signature, broadcaster submits); executes the payout. */
  approve(bloxTx: string): Promise<string>;
  /** Keep the on-chain allowlist equal to these labels (the load agents in the ENS fleet). */
  allowOnly(labels: string[]): Promise<{ tx: string | null; added: string[]; removed: string[] }>;
  allowed(): Promise<string[]>;
}

export function governedMarket(g: Governed, agentKeys: Record<string, string>): GovernedMarket {
  const addressOf = (label: string) => (label === OUTSIDER ? OUTSIDER_ADDRESS : (getAddress(evmAddressOf(agentKeys[label])) as Address));
  const labelOf = (address: string) => [...Object.keys(agentKeys), OUTSIDER].find((l) => addressOf(l).toLowerCase() === address.toLowerCase()) ?? address;
  let acct: Address | undefined;
  const account = async () => (acct ??= await g.account());
  return {
    account,
    rewardWei: (kWh) => (g.rewardWeiPerKWh * BigInt(Math.round(kWh * 1000))) / 1000n,
    async request(label, wei, round, opts) {
      if (!agentKeys[label] && label !== OUTSIDER) return { ok: false, reason: `unknown agent ${label}` };
      try {
        const r = await requestPayout(g.c, await account(), addressOf(label), wei, round);
        return { ok: true, bloxTx: r.txId.toString(), tx: r.tx };
      } catch (e) {
        const why = explainError(e);
        const reason = why.errorName === "Unknown" ? why.message.split("\n")[0].slice(0, 200) : why.errorName;
        if (!opts?.proveRefusal) return { ok: false, reason };
        const tx = await recordRejectedPayout(g.c, await account(), addressOf(label), wei, round);
        return { ok: false, reason, tx };
      }
    },
    async approve(bloxTx) {
      return approvePayout(g.c, await account(), BigInt(bloxTx));
    },
    async allowOnly(labels) {
      const r = await syncAllowlist(g.c, await account(), labels.filter((l) => agentKeys[l]).map(addressOf));
      return { tx: r.tx, added: r.added.map(labelOf), removed: r.removed.map(labelOf) };
    },
    async allowed() {
      return (await allowedRecipients(g.c, await account())).map(labelOf);
    },
  };
}

/** The governed payout leg when configured (BLOX_RECOVERY and keys), else undefined. */
export function governedMarketFromEnv(env: NodeJS.ProcessEnv, agentKeys: Record<string, string>): GovernedMarket | undefined {
  const g = governedFromEnv(env);
  return g ? governedMarket(g, agentKeys) : undefined;
}
