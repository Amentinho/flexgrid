import {
  BasicFactory,
  GUARD_CONTROLLER_FUNCTION_SELECTORS as G,
  GUARD_CONTROLLER_OPERATION_TYPES,
  GuardConfigActionType,
  GuardController,
  MetaTransactionSigner,
  RUNTIME_RBAC_FUNCTION_SELECTORS as R,
  RUNTIME_RBAC_OPERATION_TYPES,
  RoleConfigActionType,
  assertInnerSuccess,
  explainError,
  encodeRegisterFunction,
  RuntimeRBAC,
  TxAction,
  createBitmapFromActions,
  encodeAddFunctionToRole,
  encodeAddTargetToWhitelist,
  encodeAddWallet,
  encodeCreateRole,
  encodeRemoveTargetFromWhitelist,
  basicFactorySendGasLimit,
  getOfficialBasicMint,
  resolveOfficialNetwork,
  guardConfigBatchExecutionParams,
  roleConfigBatchExecutionParams,
  txIdFromReceipt,
  type GuardConfigAction,
  type MetaTransaction,
  type RoleConfigAction,
} from "@bloxchain/sdk";
import { createPublicClient, createWalletClient, encodeAbiParameters, http, keccak256, toBytes, toHex, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { basicAccountAbi } from "@bloxchain/sdk/abi";
import official from "@bloxchain/contracts/official-deployed-addresses.json";
import { evmKey } from "../ens/chain";

/**
 * The grid's governed payout account (Bloxchain BasicAccount on Sepolia, minted by the official factory).
 *
 * Roles:
 *  - owner        = market operator: configures the account and signs the human approval of each payout;
 *  - broadcaster  = settlement service: submits signed meta-transactions and pays their gas;
 *  - recovery     = the project owner's own wallet;
 *  - FLEXGRID_PAYOUT_AGENT (custom) = the grid agent: may only *request* payouts.
 *
 * A payout is a call to `flexgridReward(bytes32 round)` on the winning agent's own address, carrying the
 * reward as Sepolia ETH value; the round id travels as the call's data (a memo). The account only lets that
 * function reach targets on its allowlist, which mirrors the ENS fleet, so a payout to an address outside the
 * fleet (a pruned agent, a typo, a compromised grid agent's own pick) reverts on-chain at request time.
 * An allowed request waits behind the time lock (≥ 1 day) until the owner signs an approval; the broadcaster
 * submits it and it executes at once (EngineBlox does not apply the time lock on the meta-approval path).
 *
 * Why not an ERC20 payout: BasicAccount disables attached payments (and the payment-recipient allowlist), and
 * a plain `transfer(to, amount)` call is allowlisted by token contract only, not by recipient.
 */

export const PAYOUT_ROLE_NAME = "FLEXGRID_PAYOUT_AGENT";
export const PAYOUT_ROLE = keccak256(toBytes(PAYOUT_ROLE_NAME));
export const OWNER_ROLE = keccak256(toBytes("OWNER_ROLE"));
export const BROADCASTER_ROLE = keccak256(toBytes("BROADCASTER_ROLE"));
const selector = (sig: string) => keccak256(toBytes(sig)).slice(0, 10) as Hex;
export const REWARD_SIGNATURE = "flexgridReward(bytes32)";
export const REWARD_SELECTOR = selector(REWARD_SIGNATURE);
export const REWARD_OPERATION = "FLEXGRID_REWARD";
export const REWARD_OPERATION_TYPE = keccak256(toBytes(REWARD_OPERATION));

export const ONE_DAY = 86_400n;
const CALL_GAS = 200_000n;
/**
 * Gas for meta-transaction submits. Never use a plain estimate of the outer call: the account catches inner
 * reverts, so an estimate converges on the cheap path where the inner work runs out of gas and "succeeds" as
 * FAILED. Config batches are measured by simulating the inner call as the account (see preflight), then the
 * outer limit adds the 1/64 the EVM withholds from a nested call plus overhead.
 */
const TX_GAS_CAP = 16_000_000n; // under the EIP-7825 per-transaction cap (16,777,216)
const outerGasFor = (inner: bigint) => {
  const g = (inner * 64n) / 63n + 3_000_000n;
  return g < TX_GAS_CAP ? g : TX_GAS_CAP;
};
const APPROVE_GAS = 1_500_000n;
/** Gas for a request we expect to revert (sent only to leave a reverted tx on-chain as proof). */
const REJECT_PROOF_GAS = 300_000n;
const META_TTL = 3_600n;


export interface GovernedKeys {
  owner: string; // ENS operator key (raw hex)
  broadcaster: string; // settlement key (escrow), raw hex
  requester: string; // grid agent key, raw hex
}

export function governedClients(rpcUrl: string | undefined, keys: GovernedKeys) {
  const transport = http(rpcUrl || undefined);
  const pub = createPublicClient({ chain: sepolia, transport }) as PublicClient;
  const wallet = (k: string) => createWalletClient({ account: privateKeyToAccount(evmKey(k)), chain: sepolia, transport });
  return { pub, owner: wallet(keys.owner), broadcaster: wallet(keys.broadcaster), requester: wallet(keys.requester) };
}
type Clients = ReturnType<typeof governedClients>;

/** Waits for a write and returns the receipt; throws if it reverted. */
async function mined(pub: PublicClient, r: { hash: Hex; wait: () => Promise<{ status: string; transactionHash: Hex }> }) {
  const receipt = await r.wait();
  if (receipt.status !== "success") throw new Error(`transaction reverted: ${r.hash}`);
  // Public RPCs lag by a block; wait until reads see it (same reason as the ENS client).
  for (let i = 0; i < 15 && (await pub.getBlockNumber()) < (receipt as unknown as { blockNumber: bigint }).blockNumber + 1n; i++) await new Promise((s) => setTimeout(s, 2000));
  return receipt;
}

export function factoryFor(c: Clients) {
  // Official addresses come from the catalog shipped in @bloxchain/contracts, not hard-coded.
  const network = resolveOfficialNetwork(official as never, sepolia.id);
  return new BasicFactory(c.pub, c.owner, getOfficialBasicMint(network).factory, sepolia, basicFactorySendGasLimit(network));
}

/** The account's address is deterministic: owner + index 0 (the CREATE2 mint below). */
export async function predictAccount(c: Clients): Promise<Address> {
  const f = factoryFor(c);
  return f.predictClone({ deployer: c.owner.account.address, initialOwner: c.owner.account.address, index: 0n });
}

export async function mintAccount(c: Clients, recovery: Address): Promise<{ address: Address; tx?: Hex }> {
  const address = await predictAccount(c);
  const code = await c.pub.getCode({ address });
  if (code && code !== "0x") return { address };
  const f = factoryFor(c);
  const r = await f.cloneBloxDeterministic(
    { initialOwner: c.owner.account.address, broadcaster: c.broadcaster.account.address, recovery, timeLockPeriodSec: ONE_DAY, index: 0n },
    { from: c.owner.account.address },
  );
  const receipt = await mined(c.pub, r);
  return { address, tx: receipt.transactionHash };
}

/**
 * Simulates the batch's inner call as the account itself. A config meta-transaction that fails inside is
 * still a mined, successful transaction (EngineBlox records the inner FAILED status), so this preflight is
 * what surfaces the real error before anything is sent.
 */
async function preflight(c: Clients, account: Address, fn: "executeRoleConfigBatch" | "executeGuardConfigBatch", actions: RoleConfigAction[] | GuardConfigAction[]): Promise<bigint> {
  try {
    await c.pub.simulateContract({ address: account, abi: basicAccountAbi, functionName: fn, args: [actions] as never, account });
    const used = await c.pub.estimateContractGas({ address: account, abi: basicAccountAbi, functionName: fn, args: [actions] as never, account });
    // Real meta-path execution costs more than this as-account simulation (measured ~1.6x): double it.
    const inner = used * 2n + 500_000n;
    return inner < 12_000_000n ? inner : 12_000_000n;
  } catch (e) {
    const why = explainError(e);
    throw new Error(`${fn} would fail inside the account: ${why.errorName} ${JSON.stringify(why.args, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`);
  }
}

/** Owner signs a request-and-approve meta-transaction for a config batch; the broadcaster submits it. */
async function configBatch(c: Clients, account: Address, kind: "role" | "guard", actions: RoleConfigAction[] | GuardConfigAction[]) {
  const innerGas = await preflight(c, account, kind === "role" ? "executeRoleConfigBatch" : "executeGuardConfigBatch", actions);
  const owner = c.owner.account.address;
  const reader = new GuardController(c.pub, c.owner, account, sepolia);
  const exec = kind === "role" ? R.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR : G.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR;
  const handler = kind === "role" ? R.ROLE_CONFIG_BATCH_META_SELECTOR : G.GUARD_CONFIG_BATCH_META_SELECTOR;
  const opType = kind === "role" ? RUNTIME_RBAC_OPERATION_TYPES.ROLE_CONFIG_BATCH : GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_CONFIG_BATCH;
  const params = kind === "role" ? roleConfigBatchExecutionParams(c.pub, zeroAddress, actions as RoleConfigAction[]) : guardConfigBatchExecutionParams(c.pub, zeroAddress, actions as GuardConfigAction[]);
  const metaParams = await reader.createMetaTxParams(account, handler, TxAction.SIGN_META_REQUEST_AND_APPROVE, META_TTL, 0n, owner);
  const unsigned = await reader.generateUnsignedMetaTransactionForNew(owner, account, 0n, innerGas, opType, exec, params, metaParams);
  const signed = await new MetaTransactionSigner(c.pub, c.owner, account, sepolia).signMetaTransactionWithWallet(unsigned);
  const opts = { from: c.broadcaster.account.address, gas: outerGasFor(innerGas) };
  const r =
    kind === "role"
      ? await new RuntimeRBAC(c.pub, c.broadcaster, account, sepolia).roleConfigBatchRequestAndApprove(signed, opts)
      : await new GuardController(c.pub, c.broadcaster, account, sepolia).guardConfigBatchRequestAndApprove(signed, opts);
  const receipt = await mined(c.pub, r);
  assertInnerSuccess(receipt as never, { address: account });
  return receipt.transactionHash;
}

const bitmap = (...a: TxAction[]) => createBitmapFromActions(a);
const lower = (xs: readonly string[]) => xs.map((x) => x.toLowerCase());

/** Registers flexgridReward(bytes32) as a guarded function on the account (once). */
export async function registerRewardFunction(c: Clients, account: Address) {
  const reader = new GuardController(c.pub, c.owner, account, sepolia);
  if (lower(await reader.getSupportedFunctions()).includes(REWARD_SELECTOR.toLowerCase())) return null;
  return configBatch(c, account, "guard", [
    {
      actionType: GuardConfigActionType.REGISTER_FUNCTION,
      data: encodeRegisterFunction(c.pub, zeroAddress, REWARD_SIGNATURE, REWARD_OPERATION, [
        TxAction.EXECUTE_TIME_DELAY_REQUEST,
        TxAction.SIGN_META_APPROVE,
        TxAction.EXECUTE_META_APPROVE,
        TxAction.SIGN_META_CANCEL,
        TxAction.EXECUTE_META_CANCEL,
      ]),
    },
  ]);
}

/**
 * Creates the payout role for the grid agent and grants the approve path to owner and broadcaster.
 * Small batches, each skipped when already in place, so a re-run only does what is missing.
 */
export async function configureRoles(c: Clients, account: Address, say: (l: string) => void = () => {}) {
  const reader = new GuardController(c.pub, c.owner, account, sepolia);
  const z = zeroAddress;
  const grant = (role: Hex, sel: Hex, ...a: TxAction[]): RoleConfigAction => ({
    actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
    data: encodeAddFunctionToRole(c.pub, z, role, { functionSelector: sel, grantedActionsBitmap: bitmap(...a), handlerForSelectors: [sel] }),
  });
  const has = async (role: Hex, sel: Hex) =>
    ((await reader.getActiveRolePermissions(role)) as { functionSelector: Hex }[]).some((p) => p.functionSelector.toLowerCase() === sel.toLowerCase());

  if (!lower(await reader.getSupportedRoles()).includes(PAYOUT_ROLE.toLowerCase())) {
    say(`payout role created for the grid agent (${await configBatch(c, account, "role", [
      { actionType: RoleConfigActionType.CREATE_ROLE, data: encodeCreateRole(c.pub, z, PAYOUT_ROLE_NAME, 1n) },
      { actionType: RoleConfigActionType.ADD_WALLET, data: encodeAddWallet(c.pub, z, PAYOUT_ROLE, c.requester.account.address) },
    ])})`);
  }
  const steps: [string, Hex, Hex, TxAction[]][] = [
    // The grid agent may request a reward (handler executeWithTimeLock + the reward function), nothing else.
    ["grid agent may request (handler)", PAYOUT_ROLE, G.EXECUTE_WITH_TIMELOCK_SELECTOR, [TxAction.EXECUTE_TIME_DELAY_REQUEST]],
    ["grid agent may request rewards", PAYOUT_ROLE, REWARD_SELECTOR, [TxAction.EXECUTE_TIME_DELAY_REQUEST]],
    // Owner signs approvals (and cancellations) of rewards; the broadcaster submits them.
    ["owner signs reward approvals", OWNER_ROLE, REWARD_SELECTOR, [TxAction.SIGN_META_APPROVE, TxAction.SIGN_META_CANCEL]],
    ["broadcaster submits reward approvals", BROADCASTER_ROLE, REWARD_SELECTOR, [TxAction.EXECUTE_META_APPROVE, TxAction.EXECUTE_META_CANCEL]],
  ];
  for (const [what, role, sel, actions] of steps) {
    if (await has(role, sel)) continue;
    say(`${what} (${await configBatch(c, account, "role", [grant(role, sel, ...actions)])})`);
  }
}

/** Addresses the reward function may reach (the on-chain allowlist). */
export async function allowedRecipients(c: Clients, account: Address): Promise<Address[]> {
  return new GuardController(c.pub, c.owner, account, sepolia).getFunctionWhitelistTargets(REWARD_SELECTOR);
}

/** Makes the allowlist equal `wanted` (the load agents in the ENS fleet). */
export async function syncAllowlist(c: Clients, account: Address, wanted: Address[]) {
  const current = lower(await allowedRecipients(c, account));
  const want = lower(wanted);
  const added = want.filter((a) => !current.includes(a));
  const removed = current.filter((a) => !want.includes(a));
  const z = zeroAddress;
  const actions: GuardConfigAction[] = [
    ...added.map((a) => ({ actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST, data: encodeAddTargetToWhitelist(c.pub, z, REWARD_SELECTOR, a as Address) })),
    ...removed.map((a) => ({ actionType: GuardConfigActionType.REMOVE_TARGET_FROM_WHITELIST, data: encodeRemoveTargetFromWhitelist(c.pub, z, REWARD_SELECTOR, a as Address) })),
  ];
  if (!actions.length) return { tx: null, added, removed };
  return { tx: await configBatch(c, account, "guard", actions), added, removed };
}

/** The grid agent asks the account to pay `wei` to `recipient` for `round`. Reverts if the recipient isn't allowed. */
export async function requestPayout(c: Clients, account: Address, recipient: Address, wei: bigint, round: string) {
  const gc = new GuardController(c.pub, c.requester, account, sepolia);
  const memo = encodeAbiParameters([{ type: "bytes32" }], [toHex(round.slice(0, 32), { size: 32 })]);
  const r = await gc.executeWithTimeLock(recipient, wei, REWARD_SELECTOR, memo, CALL_GAS, REWARD_OPERATION_TYPE, { from: c.requester.account.address });
  const receipt = await mined(c.pub, r);
  const txId = txIdFromReceipt(receipt as never, { address: account });
  if (txId === undefined) throw new Error(`no Bloxchain txId in receipt ${receipt.transactionHash}`);
  return { txId, tx: receipt.transactionHash };
}

/**
 * Proof of a refusal on-chain. After the contract has refused a request in simulation, send the same request
 * anyway (the SDK's documented `simulationMode: "skip"`) with an explicit gas limit, so the revert is mined
 * on Sepolia and can be opened in a block explorer. Returns the reverted transaction's hash.
 */
export async function recordRejectedPayout(c: Clients, account: Address, recipient: Address, wei: bigint, round: string) {
  const gc = new GuardController(c.pub, c.requester, account, sepolia);
  const memo = encodeAbiParameters([{ type: "bytes32" }], [toHex(round.slice(0, 32), { size: 32 })]);
  const r = await gc.executeWithTimeLock(recipient, wei, REWARD_SELECTOR, memo, CALL_GAS, REWARD_OPERATION_TYPE, {
    from: c.requester.account.address,
    gas: REJECT_PROOF_GAS,
    simulationMode: "skip",
  });
  const receipt = await r.wait();
  if (receipt.status === "success") throw new Error(`UNEXPECTED: the contract accepted the request (${receipt.transactionHash})`);
  return receipt.transactionHash;
}

/** Human approval: the owner signs, the broadcaster submits; the payout executes in the same transaction. */
export async function approvePayout(c: Clients, account: Address, txId: bigint) {
  const owner = c.owner.account.address;
  const reader = new GuardController(c.pub, c.owner, account, sepolia);
  const metaParams = await reader.createMetaTxParams(account, G.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR, TxAction.SIGN_META_APPROVE, META_TTL, 0n, owner);
  const unsigned: MetaTransaction = await reader.generateUnsignedMetaTransactionForExisting(txId, metaParams);
  const signed = await new MetaTransactionSigner(c.pub, c.owner, account, sepolia).signMetaTransactionWithWallet(unsigned);
  const r = await new GuardController(c.pub, c.broadcaster, account, sepolia).approveTimeLockExecutionWithMetaTx(signed, { from: c.broadcaster.account.address, gas: APPROVE_GAS });
  const receipt = await mined(c.pub, r);
  assertInnerSuccess(receipt as never, { address: account });
  return receipt.transactionHash;
}
