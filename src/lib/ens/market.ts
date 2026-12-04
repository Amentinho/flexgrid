import { namehash, zeroAddress, type Address } from "viem";
import { authorizeTextKey, evmAddressOf, evmKey, parentState, readText, sepoliaClients, unregisterSubname, writeTexts, type Wallet } from "./chain";
import { registryAbi, resolverAbi } from "./contracts";
import { AGENT_WRITABLE_KEY, KEY, statusLine } from "./records";
import { createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

/**
 * What a market round needs from ENS, behind a small interface so rounds stay testable:
 *  - fleet(): who may bid, read from the parent's flexgrid.fleet record (null if ENS is unreachable);
 *  - prune(label): the operator revokes the agent's write access, unregisters the subname and
 *    drops it from the fleet record;
 *  - reportStatus(label, history): the AGENT itself writes its delivery record to its own name,
 *    using the one key its resolver lets it write.
 */
export interface EnsMarket {
  parent: string;
  fleet(): Promise<string[] | null>;
  prune(label: string): Promise<string | null>;
  reportStatus(label: string, history: boolean[]): Promise<string | null>;
}

export function ensMarket(opts: { rpcUrl?: string; ownerKey: string; parent: string; agentKeys: Record<string, string> }): EnsMarket {
  const { pub, wallet } = sepoliaClients(opts.rpcUrl, opts.ownerKey);
  const parent = opts.parent;

  const resolverOf = (registry: Address, label: string) =>
    pub.readContract({ address: registry, abi: registryAbi, functionName: "getResolver", args: [label] });

  const fleet = async () => {
    const raw = await readText(pub, parent, KEY.fleet);
    return raw === null ? null : raw.split(",").map((s) => s.trim()).filter(Boolean);
  };

  return {
    parent,
    fleet,
    async prune(label) {
      const p = await parentState(pub, parent);
      if (p.available) throw new Error(`${parent} is not registered`);
      // Revoke the agent's own write access first (needs its resolver, which unregister forgets).
      const resolver = await resolverOf(p.subregistry, label);
      const key = opts.agentKeys[label];
      if (key && resolver !== zeroAddress) await authorizeTextKey(pub, wallet, resolver, `${label}.${parent}`, AGENT_WRITABLE_KEY, evmAddressOf(key), false);
      const tx = await unregisterSubname(pub, wallet, p.subregistry, label);
      const current = (await fleet()) ?? [];
      if (current.includes(label)) await writeTexts(pub, wallet, p.resolver, parent, [[KEY.fleet, current.filter((l) => l !== label).join(",")]]);
      return tx;
    },
    async reportStatus(label, history) {
      const key = opts.agentKeys[label];
      if (!key) return null;
      const name = `${label}.${parent}`;
      const p = await parentState(pub, parent);
      const resolver = await resolverOf(p.subregistry, label);
      if (resolver === zeroAddress) return null; // not (or no longer) registered
      const agent = createWalletClient({ account: privateKeyToAccount(evmKey(key)), chain: sepolia, transport: http(opts.rpcUrl || undefined) }) as Wallet;
      const hash = await agent.writeContract({ address: resolver, abi: resolverAbi, functionName: "setText", args: [namehash(name), AGENT_WRITABLE_KEY, statusLine(history)], chain: sepolia, account: agent.account });
      const r = await pub.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new Error(`status write reverted: ${hash}`);
      return hash;
    },
  };
}

/** ENS for rounds when configured (ENS_OWNER_KEY + ENS_PARENT_NAME), else undefined. */
export function ensMarketFromEnv(env: NodeJS.ProcessEnv, agentKeys: Record<string, string>): EnsMarket | undefined {
  if (!env.ENS_OWNER_KEY || !env.ENS_PARENT_NAME || env.ENS_DISABLED === "1") return undefined;
  return ensMarket({ rpcUrl: env.SEPOLIA_RPC_URL, ownerKey: env.ENS_OWNER_KEY, parent: env.ENS_PARENT_NAME, agentKeys });
}
