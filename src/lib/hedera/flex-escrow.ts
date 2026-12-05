import {
  AccountAllowanceApproveTransaction,
  AccountId,
  ContractExecuteTransaction,
  ContractId,
  TokenId,
  type Client,
  type PrivateKey,
} from "@hiero-ledger/sdk";
import { createPublicClient, createWalletClient, decodeFunctionResult, encodeFunctionData, http, keccak256, toHex, type Abi, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hederaTestnet } from "viem/chains";
import artifact from "../../../contracts/FlexEscrow.json";

/**
 * The FlexEscrow smart contract on Hedera (contracts/FlexEscrow.sol): holds each winner's bond and the grid's payment
 * in FLEX and releases them by the contract's own rule (>= 90% delivered pays the agent, otherwise the grid).
 * Calls are plain Hedera ContractExecute transactions; the contract moves FLEX through the HTS system contract.
 */

export const ESCROW_ABI = artifact.abi as Abi;
export const ESCROW_BYTECODE = artifact.bytecode as Hex;

/** Gas limits: Hedera charges for most of the limit, so keep them near what the calls need. */
export const GAS = { deploy: 2_500_000, associate: 900_000, open: 400_000, settle: 300_000, approve: 300_000, cancel: 300_000 } as const;

/** The long-zero EVM address of a Hedera entity 0.0.N (how the HTS system contract names accounts and tokens). */
export function longZero(id: string): Hex {
  const num = BigInt(id.split(".")[2]);
  return `0x${num.toString(16).padStart(40, "0")}`;
}

/** Both addresses an account can appear as to a contract: long-zero, and its ECDSA alias if it has one. */
export function callerAddresses(accountId: string, key?: PrivateKey): Hex[] {
  const out: Hex[] = [longZero(accountId)];
  try {
    if (key && key.type === "secp256k1") out.push(`0x${key.publicKey.toEvmAddress().replace(/^0x/, "")}` as Hex);
  } catch {
    /* ED25519 keys have no EVM alias */
  }
  return out;
}

const mainAddressCache = new Map<string, Hex>();

/**
 * The account's main EVM address, as the mirror node reports it: its public-key alias if it has one, else long-zero.
 * HTS rejects the long-zero form for an aliased account in EVM-side transfers (INVALID_ACCOUNT_ID), so every
 * account handed to the contract goes through this.
 */
export async function mainEvmAddress(mirror: string, accountId: string): Promise<Hex> {
  const hit = mainAddressCache.get(accountId);
  if (hit) return hit;
  const r = await fetch(`${mirror}/accounts/${accountId}`);
  if (!r.ok) throw new Error(`mirror node: no account ${accountId} (${r.status})`);
  const j = (await r.json()) as { evm_address?: string };
  const addr = (j.evm_address && /^0x[0-9a-fA-F]{40}$/.test(j.evm_address) ? j.evm_address : longZero(accountId)) as Hex;
  mainAddressCache.set(accountId, addr);
  return addr;
}

/** The contract's id for a market round (bytes32). */
export const roundKey = (round: string): Hex => keccak256(toHex(round));

export interface DeployArgs {
  tokenId: string;
  /** The grid's main EVM address (mainEvmAddress). */
  grid: Hex;
  settlers: Hex[];
  approvers: Hex[];
  approvalThresholdUnits: bigint;
}

/** Hedera testnet's public JSON-RPC relay (docs: evm/development/json-rpc, chain id 296). */
export const TESTNET_RELAY = "https://testnet.hashio.io/api";

/**
 * Deploy through the JSON-RPC relay as a normal EVM transaction signed by the operator's ECDSA key.
 * (The SDK's ContractCreateFlow needs a fee cap above ~21.47 HBAR for this contract, which the SDK cannot set:
 * it checks the cap as a 32-bit tinybar integer.) Returns the 0.0.x contract id from the mirror node.
 */
export async function deployEscrow(operatorKey: PrivateKey, a: DeployArgs, opts: { rpcUrl?: string; mirror: string }): Promise<{ contractId: string; evmAddress: Hex; tx: Hex }> {
  if (operatorKey.type !== "secp256k1") throw new Error("deploying through the EVM relay needs an ECDSA (secp256k1) operator key");
  const account = privateKeyToAccount(`0x${operatorKey.toStringRaw().replace(/^0x/, "")}`);
  const transport = http(opts.rpcUrl || TESTNET_RELAY);
  const wallet = createWalletClient({ account, chain: hederaTestnet, transport });
  const pub = createPublicClient({ chain: hederaTestnet, transport });
  const hash = await wallet.deployContract({
    abi: ESCROW_ABI,
    bytecode: ESCROW_BYTECODE,
    args: [longZero(a.tokenId), a.grid, a.settlers, a.approvers, a.approvalThresholdUnits],
    gas: BigInt(GAS.deploy),
  });
  const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`deploy failed (${receipt.status})  ${hash}`);
  const evmAddress = receipt.contractAddress;
  for (let i = 0; i < 20; i++) {
    const r = await fetch(`${opts.mirror}/contracts/${evmAddress}`);
    if (r.ok) {
      const j = (await r.json()) as { contract_id?: string };
      if (j.contract_id) return { contractId: j.contract_id, evmAddress, tx: hash };
    }
    await new Promise((res) => setTimeout(res, 3000));
  }
  throw new Error(`deployed at ${evmAddress} (${hash}) but the mirror node has no contract id yet`);
}

/** Run one contract function as the client's operator; throws on revert. Returns the tx id and decoded result. */
export async function callEscrow(client: Client, contractId: string, fn: string, args: unknown[], gas: number): Promise<{ tx: string; result?: unknown }> {
  const data = encodeFunctionData({ abi: ESCROW_ABI, functionName: fn, args });
  const resp = await new ContractExecuteTransaction()
    .setContractId(ContractId.fromString(contractId))
    .setGas(gas)
    .setFunctionParameters(Buffer.from(data.slice(2), "hex"))
    .execute(client);
  const record = await resp.getRecord(client); // throws with CONTRACT_REVERT_EXECUTED if the contract reverted
  const bytes = record.contractFunctionResult?.bytes;
  const result = bytes && bytes.length ? decodeFunctionResult({ abi: ESCROW_ABI, functionName: fn, data: toHex(bytes) }) : undefined;
  return { tx: resp.transactionId.toString(), result };
}

/** The grid lets the contract pull payments (a standing FLEX allowance, signed by the grid's own key). */
export async function approveGridAllowance(gridClient: Client, a: { tokenId: string; grid: string; contractId: string; units: bigint }): Promise<string> {
  const tx = await new AccountAllowanceApproveTransaction()
    .approveTokenAllowance(TokenId.fromString(a.tokenId), AccountId.fromString(a.grid), AccountId.fromString(a.contractId), a.units)
    .execute(gridClient);
  const r = await tx.getReceipt(gridClient);
  if (r.status.toString() !== "SUCCESS") throw new Error(`grid allowance failed: ${r.status}`);
  return tx.transactionId.toString();
}

export interface EscrowContract {
  contractId: string;
  open(round: string, agentAccount: string, priceUnits: bigint, bondUnits: bigint): Promise<string>;
  /** Report the metered delivery; the contract decides. `verified` is the contract's verdict. */
  settle(round: string, agentAccount: string, committedKWh: number, deliveredKWh: number): Promise<{ tx: string; verified: boolean }>;
  approve(round: string, agentAccount: string): Promise<string>;
  cancel(round: string, agentAccount: string): Promise<string>;
}

/** Bind the contract to the market's clients: settler = escrow key, approver = operator (the human approval). */
export function escrowContract(contractId: string, settler: Client, approver: Client, mirror: string): EscrowContract {
  const wh = (kWh: number) => BigInt(Math.round(kWh * 1000));
  const addr = (agent: string) => mainEvmAddress(mirror, agent);
  return {
    contractId,
    open: async (round, agent, price, bond) => (await callEscrow(settler, contractId, "open", [roundKey(round), await addr(agent), price, bond], GAS.open)).tx,
    settle: async (round, agent, committed, delivered) => {
      const r = await callEscrow(settler, contractId, "settle", [roundKey(round), await addr(agent), wh(committed), wh(delivered)], GAS.settle);
      return { tx: r.tx, verified: r.result === true };
    },
    approve: async (round, agent) => (await callEscrow(approver, contractId, "approve", [roundKey(round), await addr(agent)], GAS.approve)).tx,
    cancel: async (round, agent) => (await callEscrow(settler, contractId, "cancel", [roundKey(round), await addr(agent)], GAS.cancel)).tx,
  };
}
