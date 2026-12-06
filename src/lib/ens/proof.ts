import { zeroAddress, type Address, type PublicClient } from "viem";
import { parentState, readAddress, readText, subnameStatus } from "./chain";
import { ENS_V2_SEPOLIA as A, registryAbi, STATUS } from "./contracts";
import { KEY } from "./records";

/**
 * A live, verifiable read of one ENS name straight from the ENSv2 contracts on Sepolia: which registry
 * holds it, its resolver, its address and text records, and the block it was read at. Used by the
 * /ens/<name> page because ENS's own Sepolia web apps do not list names on these contracts yet.
 */
export interface EnsProof {
  name: string;
  block: bigint;
  registered: boolean;
  /** .eth registry that holds the parent; the parent's own registry (subnames); the name's resolver. */
  ethRegistry: Address;
  parentRegistry: Address | null;
  resolver: Address | null;
  universalResolver: Address;
  expiry: bigint | null;
  address: Address | null;
  texts: [key: string, value: string][];
  /** Subnames listed in the parent's fleet record (parent only). */
  fleet: string[];
}

const TEXT_KEYS: string[] = [KEY.role, KEY.hedera, KEY.mandate, KEY.status, KEY.fleet, KEY.network, KEY.token, KEY.topic, KEY.web, KEY.description, KEY.context];

export async function readEnsProof(pub: PublicClient, name: string): Promise<EnsProof> {
  const labels = name.toLowerCase().split(".");
  if (labels.length < 2 || labels[labels.length - 1] !== "eth") throw new Error("expected a .eth name");
  const parent = labels.slice(-2).join(".");
  const [block, ps] = await Promise.all([pub.getBlockNumber(), parentState(pub, parent)]);
  const isParent = labels.length === 2;
  const parentRegistry = ps.available || ps.subregistry === zeroAddress ? null : (ps.subregistry as Address);

  let registered = !ps.available;
  let resolver: Address | null = ps.available ? null : (ps.resolver as Address);
  if (!isParent) {
    const label = labels[0];
    registered = parentRegistry ? (await subnameStatus(pub, parentRegistry, label)) === STATUS.REGISTERED : false;
    resolver = registered && parentRegistry ? ((await pub.readContract({ address: parentRegistry, abi: registryAbi, functionName: "getResolver", args: [label] })) as Address) : null;
  }

  const [address, values] = await Promise.all([
    registered ? readAddress(pub, name) : Promise.resolve(null),
    registered ? Promise.all(TEXT_KEYS.map((k) => readText(pub, name, k))) : Promise.resolve(TEXT_KEYS.map(() => null)),
  ]);
  const texts: [string, string][] = [];
  TEXT_KEYS.forEach((k, i) => {
    const v = values[i];
    if (v) texts.push([k, v]);
  });
  const fleetValue = texts.find(([k]) => k === KEY.fleet)?.[1] ?? "";
  return {
    name,
    block,
    registered,
    ethRegistry: A.ethRegistry,
    parentRegistry,
    resolver: resolver && resolver !== zeroAddress ? resolver : null,
    universalResolver: A.universalResolverV2,
    expiry: isParent && !ps.available ? ps.expiry : null,
    address: address ?? null,
    texts,
    fleet: isParent ? fleetValue.split(",").map((s) => s.trim()).filter(Boolean) : [],
  };
}
