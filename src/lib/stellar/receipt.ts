/**
 * The savings receipt of one payout. The figures and the meter's signature come from the account's entry in
 * contract storage, so a receipt outlives RPC events; the page re-checks the signature in the visitor's browser.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { SIM_PROFILES } from "../sim/meter";
import { server } from "./chain";
import type { StellarConfig } from "./config";
import { escrowReader, type Account } from "./escrow";
import { formatToken } from "./money";

export interface ReceiptView {
  contractId: string;
  account: string;
  round: string;
  device: string;
  at: string;
  replay: boolean;
  normalWh: string;
  usedWh: string;
  savedWh: string;
  committedWh: string;
  pricePerKWh: string;
  paid: string;
  delivered: boolean;
  tokenCode: string;
  meterKey: string;
  signature: string;
  /** The device's usual power and the noise the simulator adds, which "normal use" is modelled from. */
  usual: { kW: number; noisePercent: number } | null;
  /** Hash of the settlement transaction, when the network's history still has it. */
  settlement: string | null;
}

export function receiptFrom(account: Account, round: bigint) {
  return account.receipts.find((r) => r.round === round) ?? null;
}

/** The settlement is the verifier's transaction in the ledger whose time the contract wrote on the receipt. */
export function findSettlement(transactions: { hash: string; created_at: string; successful: boolean }[], at: bigint): string | null {
  return transactions.find((t) => t.successful && Date.parse(t.created_at) === Number(at) * 1000)?.hash ?? null;
}

const HORIZON = "https://horizon-testnet.stellar.org";

async function settlementHash(verifier: string, at: bigint): Promise<string | null> {
  try {
    const res = await fetch(`${HORIZON}/accounts/${verifier}/transactions?order=desc&limit=200`, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return null;
    return findSettlement((await res.json())._embedded.records, at);
  } catch {
    return null; // the receipt stands without the link
  }
}

export async function stellarReceipt(cfg: StellarConfig, address: string, round: bigint): Promise<ReceiptView | null> {
  const escrow = escrowReader(server(cfg.rpcUrl), Keypair.fromSecret(cfg.operatorKey).publicKey(), cfg.contractId);
  const account = await escrow.account(address);
  const r = account && receiptFrom(account, round);
  if (!account || !r) return null;
  const profile = SIM_PROFILES[account.device];
  return {
    contractId: cfg.contractId,
    account: address,
    round: String(round),
    device: account.device,
    at: new Date(Number(r.at) * 1000).toISOString(),
    replay: r.replay,
    normalWh: String(r.normalWh),
    usedWh: String(r.usedWh),
    savedWh: String(r.savedWh),
    committedWh: String(r.committedWh),
    pricePerKWh: formatToken(r.pricePerKWh, 3),
    paid: formatToken(r.paid, 4),
    delivered: r.delivered,
    tokenCode: cfg.tokenCode,
    meterKey: account.meter.toString("hex"),
    signature: r.signature.toString("hex"),
    usual: profile ? { kW: profile.baselineKW, noisePercent: Math.round(profile.baselineNoise * 100) } : null,
    settlement: await settlementHash(Keypair.fromSecret(cfg.verifierKey).publicKey(), r.at),
  };
}

export const DEVICE_NAMES: Record<string, string> = { ev: "EV charger", heatpump: "Heat pump", boiler: "Water heater", workshop: "Workshop" };
