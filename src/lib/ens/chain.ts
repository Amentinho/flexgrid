import {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  labelhash,
  namehash,
  encodeFunctionData,
  parseEventLogs,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
  type Account,
  type Chain,
  type Transport,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";
import {
  ALL_ROLES,
  ENS_V2_SEPOLIA as A,
  STATUS,
  erc20Abi,
  ethRegistrarAbi,
  factoryAbi,
  predictProxyAddress,
  registrySalt,
  registryAbi,
  resolverAbi,
  resolverSalt,
  userRegistryInitAbi,
} from "./contracts";
import { dnsName, KEY, recordCalls, type TextRecords } from "./records";

export type Wallet = WalletClient<Transport, Chain, Account>;

export function sepoliaClients(rpcUrl: string | undefined, ownerKey: string) {
  const transport = http(rpcUrl || undefined);
  const account = privateKeyToAccount(evmKey(ownerKey));
  const pub = createPublicClient({ chain: sepolia, transport }) as PublicClient;
  const wallet = createWalletClient({ account, chain: sepolia, transport }) as Wallet;
  return { pub, wallet, owner: account.address };
}

/** FLEXGRID keys are raw secp256k1 hex (Hedera ECDSA keys double as Ethereum keys). */
export function evmKey(raw: string): Hex {
  const t = raw.trim().replace(/^0x/, "");
  if (!/^[0-9a-fA-F]{64}$/.test(t)) throw new Error("expected a raw 32-byte secp256k1 key");
  return `0x${t}`;
}
export const evmAddressOf = (raw: string): Address => privateKeyToAccount(evmKey(raw)).address;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function send(pub: PublicClient, wallet: Wallet, req: Parameters<Wallet["writeContract"]>[0]) {
  const hash = await wallet.writeContract(req);
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`transaction reverted: ${hash}`);
  // Public RPCs load-balance across nodes that can lag a block; wait until reads see this block,
  // otherwise the next gas estimate can run against stale state (e.g. a proxy with no code yet).
  for (let i = 0; i < 20 && (await pub.getBlockNumber()) < receipt.blockNumber + 1n; i++) await sleep(2000);
  return receipt;
}

/** Deploys a proxy through the Verifiable Factory unless it already exists at its CREATE2 address. */
export async function ensureProxy(
  pub: PublicClient,
  wallet: Wallet,
  impl: Address,
  salt: bigint,
  initData: Hex,
): Promise<{ address: Address; deployed: boolean; tx?: Hex }> {
  const proxyLogic = await pub.readContract({ address: A.verifiableFactory, abi: factoryAbi, functionName: "proxyLogic" });
  const predicted = predictProxyAddress({ factory: A.verifiableFactory, proxyLogic, deployer: wallet.account.address, salt });
  const code = await pub.getCode({ address: predicted });
  if (code && code !== "0x") return { address: predicted, deployed: false };
  const receipt = await send(pub, wallet, { address: A.verifiableFactory, abi: factoryAbi, functionName: "deployProxy", args: [impl, salt, initData], chain: wallet.chain, account: wallet.account });
  const [log] = parseEventLogs({ abi: factoryAbi, eventName: "ProxyDeployed", logs: receipt.logs });
  if (!log) throw new Error("no ProxyDeployed event");
  if (log.args.proxyAddress.toLowerCase() !== predicted.toLowerCase()) throw new Error("deployed proxy address differs from the prediction");
  return { address: log.args.proxyAddress, deployed: true, tx: receipt.transactionHash };
}

/**
 * A Permissioned Resolver owned by the operator, seeded with records in the same transaction
 * (initialize runs the setters as the admin). `saltOwner` makes one resolver per agent.
 */
export function ensureResolver(pub: PublicClient, wallet: Wallet, saltOwner: Address, calls: Hex[]) {
  const init = encodeFunctionData({ abi: resolverAbi, functionName: "initialize", args: [wallet.account.address, ALL_ROLES, calls] });
  return ensureProxy(pub, wallet, A.permissionedResolverImpl, resolverSalt(saltOwner), init);
}

export function ensureUserRegistry(pub: PublicClient, wallet: Wallet, parentName: string) {
  const init = encodeFunctionData({ abi: userRegistryInitAbi, functionName: "initialize", args: [wallet.account.address, ALL_ROLES] });
  return ensureProxy(pub, wallet, A.userRegistryImpl, registrySalt(namehash(parentName)), init);
}

/** The .eth label of a parent like "flexgrid.eth". Only second-level .eth parents are supported. */
export function ethLabel(parent: string): string {
  const n = normalize(parent);
  const m = /^([^.]+)\.eth$/.exec(n);
  if (!m) throw new Error(`ENS_PARENT_NAME must be a second-level .eth name, got ${parent}`);
  return m[1];
}

/**
 * Registers <label>.eth through the ETHRegistrar's commit-reveal (paying in the Sepolia test
 * token, minted for the purpose), with subregistry and resolver set at registration.
 */
export async function registerEthName(
  pub: PublicClient,
  wallet: Wallet,
  a: { label: string; subregistry: Address; resolver: Address; durationSec: bigint; say?: (s: string) => void },
): Promise<Hex> {
  const say = a.say ?? (() => {});
  const owner = wallet.account.address;
  const tx = { chain: wallet.chain, account: wallet.account } as const;
  const [base, premium] = await pub.readContract({ address: A.ethRegistrar, abi: ethRegistrarAbi, functionName: "getRegisterPrice", args: [a.label, a.durationSec, A.mockUsdc] });
  const cost = base + premium;
  const bal = await pub.readContract({ address: A.mockUsdc, abi: erc20Abi, functionName: "balanceOf", args: [owner] });
  if (bal < cost) {
    say(`minting ${cost - bal} test-USDC units`);
    await send(pub, wallet, { ...tx, address: A.mockUsdc, abi: erc20Abi, functionName: "mint", args: [owner, cost - bal] });
  }
  const allowance = await pub.readContract({ address: A.mockUsdc, abi: erc20Abi, functionName: "allowance", args: [owner, A.ethRegistrar] });
  if (allowance < cost) await send(pub, wallet, { ...tx, address: A.mockUsdc, abi: erc20Abi, functionName: "approve", args: [A.ethRegistrar, cost] });
  const secret = keccak256(toHex(`${owner}:${a.label}:${Date.now()}:${Math.random()}`));
  const referrer = `0x${"0".repeat(64)}` as Hex;
  const commitment = await pub.readContract({ address: A.ethRegistrar, abi: ethRegistrarAbi, functionName: "makeCommitment", args: [a.label, owner, secret, a.subregistry, a.resolver, a.durationSec, referrer] });
  await send(pub, wallet, { ...tx, address: A.ethRegistrar, abi: ethRegistrarAbi, functionName: "commit", args: [commitment] });
  say("committed; waiting 70 s (MIN_COMMITMENT_AGE is 60 s)");
  await sleep(70_000);
  const r = await send(pub, wallet, { ...tx, address: A.ethRegistrar, abi: ethRegistrarAbi, functionName: "register", args: [a.label, owner, secret, a.subregistry, a.resolver, a.durationSec, A.mockUsdc, referrer] });
  return r.transactionHash;
}

export async function parentState(pub: PublicClient, parent: string) {
  const label = ethLabel(parent);
  const available = await pub.readContract({ address: A.ethRegistrar, abi: ethRegistrarAbi, functionName: "isAvailable", args: [label] });
  const subregistry = available ? zeroAddress : await pub.readContract({ address: A.ethRegistry, abi: registryAbi, functionName: "getSubregistry", args: [label] });
  const resolver = available ? zeroAddress : await pub.readContract({ address: A.ethRegistry, abi: registryAbi, functionName: "getResolver", args: [label] });
  const expiry = available ? 0n : await pub.readContract({ address: A.ethRegistry, abi: registryAbi, functionName: "getExpiry", args: [BigInt(labelhash(label))] });
  return { label, available, subregistry, resolver, expiry };
}

export async function subnameStatus(pub: PublicClient, registry: Address, label: string): Promise<number> {
  return pub.readContract({ address: registry, abi: registryAbi, functionName: "getStatus", args: [BigInt(labelhash(label))] });
}

/** Issues <label>.<parent> as a token owned by the agent's own address, pointing at its resolver. */
export async function registerSubname(pub: PublicClient, wallet: Wallet, a: { registry: Address; label: string; owner: Address; resolver: Address; expiry: bigint }) {
  if ((await subnameStatus(pub, a.registry, a.label)) === STATUS.REGISTERED) return null;
  // roleBitmap 0: the agent holds the token but cannot repoint, transfer or sub-issue it;
  // the operator keeps root roles, which is what lets the market prune it.
  const r = await send(pub, wallet, { chain: wallet.chain, account: wallet.account, address: a.registry, abi: registryAbi, functionName: "register", args: [a.label, a.owner, zeroAddress, a.resolver, 0n, a.expiry] });
  return r.transactionHash;
}

/** Prune: the subname stops resolving. Needs ROLE_UNREGISTER, which the operator holds on root. */
export async function unregisterSubname(pub: PublicClient, wallet: Wallet, registry: Address, label: string) {
  if ((await subnameStatus(pub, registry, label)) === STATUS.AVAILABLE) return null;
  const r = await send(pub, wallet, { chain: wallet.chain, account: wallet.account, address: registry, abi: registryAbi, functionName: "unregister", args: [BigInt(labelhash(label))] });
  return r.transactionHash;
}

/** Lets one account write exactly one text key of one name on a resolver (or takes it back). */
export async function authorizeTextKey(pub: PublicClient, wallet: Wallet, resolver: Address, name: string, key: string, account: Address, grant = true) {
  const r = await send(pub, wallet, { chain: wallet.chain, account: wallet.account, address: resolver, abi: resolverAbi, functionName: "authorizeTextRoles", args: [dnsName(name), key, account, grant] });
  return r.transactionHash;
}

export async function writeTexts(pub: PublicClient, wallet: Wallet, resolver: Address, name: string, texts: TextRecords) {
  const calls = recordCalls(name, texts);
  const r = await send(pub, wallet, { chain: wallet.chain, account: wallet.account, address: resolver, abi: resolverAbi, functionName: "multicall", args: [calls] });
  return r.transactionHash;
}

/**
 * Reads through viem's canonical Universal Resolver, then, if that finds nothing, through the
 * ENSv2 UniversalResolverV2 (see contracts.ts for why). Once the canonical proxy serves ENSv2
 * names on Sepolia the fallback simply stops being used.
 */
async function viaUR<T>(read: (universalResolverAddress?: Address) => Promise<T | null>): Promise<T | null> {
  const first = await read().catch(() => null);
  if (first) return first;
  return read(A.universalResolverV2).catch(() => null);
}

export function readText(pub: PublicClient, name: string, key: string) {
  return viaUR((universalResolverAddress) => pub.getEnsText({ name: normalize(name), key, universalResolverAddress }));
}

export function readAddress(pub: PublicClient, name: string) {
  return viaUR((universalResolverAddress) => pub.getEnsAddress({ name: normalize(name), universalResolverAddress }));
}

export interface FleetEntry {
  label: string;
  name: string;
  address: Address | null;
  role: string | null;
  hederaAccount: string | null;
  mandate: string | null;
  status: string | null;
  context: string | null;
}

/** The fleet as published in ENS: labels from the parent's record, details from each subname. */
export async function readFleet(pub: PublicClient, parent: string): Promise<FleetEntry[]> {
  const labels = ((await readText(pub, parent, KEY.fleet)) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return Promise.all(
    labels.map(async (label) => {
      const name = `${label}.${parent}`;
      const t = (k: string) => readText(pub, name, k);
      const [address, role, hederaAccount, mandate, status, context] = await Promise.all([
        readAddress(pub, name),
        t(KEY.role),
        t(KEY.hedera),
        t(KEY.mandate),
        t(KEY.status),
        t(KEY.context),
      ]);
      return { label, name, address, role, hederaAccount, mandate, status, context };
    }),
  );
}
