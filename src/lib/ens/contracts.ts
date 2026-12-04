import { concat, encodeAbiParameters, getCreate2Address, keccak256, parseAbi, stringToHex, type Address, type Hex } from "viem";

/**
 * ENSv2 on Sepolia. Protocol contract addresses come from the ENS Deployments table
 * (docs.ens.domains/learn/deployments, "Sepolia ENSv2") and each can be overridden by env.
 * Reads go through viem's canonical Universal Resolver first (the docs say not to pin it);
 * universalResolverV2 below is only a fallback. ABIs follow the deployment files in ensdomains/contracts-v2
 * (contracts/deployments/sepolia/*.json), i.e. what is actually on chain. For the
 * PermissionedResolver and UserRegistry those differ from the docs' reference pages:
 * initialize takes (admin, roleBitmap[, setters]), setters take a namehash, and per-key
 * write access is granted with authorizeTextRoles(name, key, account, grant).
 */
const env = (k: string, d: string) => (process.env[k] || d) as Address;

export const ENS_V2_SEPOLIA = {
  ethRegistrar: env("ENS_ETH_REGISTRAR", "0xa4449a0dd2b83007553d9b1d28b583a46a805a30"),
  ethRegistry: env("ENS_ETH_REGISTRY", "0x67b728a792e789a8978b30cf1b3b641f19354b43"),
  verifiableFactory: env("ENS_VERIFIABLE_FACTORY", "0x118bc31a50d559f7015a8da26d54b3b030cdb70f"),
  userRegistryImpl: env("ENS_USER_REGISTRY_IMPL", "0x840fa461059862ea466a711e8c98c8de732061c0"),
  permissionedResolverImpl: env("ENS_PERMISSIONED_RESOLVER_IMPL", "0x7e4b2d59938930168024201752ee5503df402303"),
  /**
   * ENSv2 UniversalResolverV2 (deployments file). Used only as a FALLBACK: on Sepolia the canonical
   * Universal Resolver proxy that viem ships does not yet find ENSv2 names (checked on chain:
   * findResolver returns 0 for them, while this contract returns their resolvers).
   */
  universalResolverV2: env("ENS_UNIVERSAL_RESOLVER_V2", "0x85edf8b6b7d4211e2b07aa687506b746357b92cf"),
  /** Test payment token on Sepolia; anyone may mint. */
  mockUsdc: env("ENS_PAYMENT_TOKEN", "0xd3322b29a7bdee707d1684676f149bf41aa3422f"),
};

/** "Grant all roles and their admin counterparts" (Verifiable Factory docs). */
export const ALL_ROLES = 0x1111111111111111111111111111111111111111111111111111111111111111n;

export const ethRegistrarAbi = parseAbi([
  "function isAvailable(string label) view returns (bool)",
  "function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)",
  "function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)",
  "function commit(bytes32 commitment)",
  "function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256 tokenId)",
]);

export const registryAbi = parseAbi([
  "function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256 tokenId)",
  "function unregister(uint256 anyId)",
  "function setSubregistry(uint256 anyId, address registry)",
  "function setResolver(uint256 anyId, address resolver)",
  "function getSubregistry(string label) view returns (address)",
  "function getResolver(string label) view returns (address)",
  "function getExpiry(uint256 anyId) view returns (uint64)",
  "function getStatus(uint256 anyId) view returns (uint8)",
]);

export const resolverAbi = parseAbi([
  "function initialize(address admin, uint256 roleBitmap, bytes[] setters)",
  "function setText(bytes32 node, string key, string value)",
  "function setAddr(bytes32 node, address addr_)",
  "function text(bytes32 node, string key) view returns (string)",
  "function authorizeTextRoles(bytes toName, string key, address account, bool grant) returns (bool)",
  "function multicall(bytes[] calls) returns (bytes[] results)",
]);

export const userRegistryInitAbi = parseAbi(["function initialize(address rootAccount, uint256 roleBitmap)"]);

export const factoryAbi = parseAbi([
  "function deployProxy(address implementation, uint256 salt, bytes data) returns (address)",
  "function proxyLogic() view returns (address)",
  "event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)",
]);

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function mint(address to, uint256 amount)",
]);

/** Registry status values (Permissioned Registry docs). */
export const STATUS = { AVAILABLE: 0, RESERVED: 1, REGISTERED: 2 } as const;

/** Salt scheme for a per-owner resolver: keccak256("OwnedResolver", owner, version). */
export function resolverSalt(owner: Address, version = 0n): bigint {
  return BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "address" }, { type: "uint256" }], [keccak256(stringToHex("OwnedResolver")), owner, version])));
}

/** Salt scheme for a per-name subname registry: keccak256("UserRegistry", namehash, version). */
export function registrySalt(node: Hex, version = 0n): bigint {
  return BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }], [keccak256(stringToHex("UserRegistry")), node, version])));
}

/** CREATE2 address of a factory proxy, known before deployment (Verifiable Factory docs). */
export function predictProxyAddress(a: { factory: Address; proxyLogic: Address; deployer: Address; salt: bigint }): Address {
  const outerSalt = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [a.deployer, a.salt]));
  const initCode = concat(["0x3d604d80600a3d3981f3363d3d373d3d3d363d73", a.proxyLogic, "0x5af43d82803e903d91602b57fd5bf3", outerSalt]);
  return getCreate2Address({ from: a.factory, salt: outerSalt, bytecodeHash: keccak256(initCode) });
}
