import { TransferTransaction, type Client } from "@hiero-ledger/sdk";

/**
 * FLEX escrow: payment only on verified delivery.
 *
 *   award     grid  -> escrow : price          (payment lock)
 *   award     agent -> escrow : bond           (bond lock, the agent's own action)
 *   verified  escrow -> agent : price + bond   (settle)
 *   failed    escrow -> grid  : price + bond   (refund + forfeited bond = penalty)
 *
 * Amounts are bigint in the token's smallest unit (FLEX has 2 decimals).
 */
export const FLEX_DECIMALS = 2;
export const BOND_BPS = 1000n; // 10% of the bid price

const UNIT = 10n ** BigInt(FLEX_DECIMALS);

/** "12.40" -> 1240n */
export function toUnits(amount: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount.trim());
  if (!m) throw new Error(`invalid FLEX amount: ${amount}`);
  const frac = (m[2] ?? "").padEnd(FLEX_DECIMALS, "0");
  return BigInt(m[1]) * UNIT + BigInt(frac);
}

/** 1240n -> "12.40" */
export function fromUnits(units: bigint): string {
  if (units < 0n) throw new Error("negative amount");
  const whole = units / UNIT;
  const frac = (units % UNIT).toString().padStart(FLEX_DECIMALS, "0");
  return `${whole}.${frac}`;
}

/** Bond = 10% of price, rounded up to the smallest unit, at least 1 unit. */
export function bondFor(priceUnits: bigint): bigint {
  if (priceUnits <= 0n) throw new Error("price must be positive");
  const b = (priceUnits * BOND_BPS + 9999n) / 10000n;
  return b > 0n ? b : 1n;
}

export interface Transfer {
  from: string; // Hedera account id
  to: string;
  units: bigint;
  kind: "payment-lock" | "bond-lock" | "settle" | "penalty" | "float";
  memo: string;
}

export interface Parties {
  grid: string;
  escrow: string;
  agent: string; // the winning load agent's Hedera account
}

export function planLocks(p: Parties, round: string, priceUnits: bigint): Transfer[] {
  const bond = bondFor(priceUnits);
  return [
    { from: p.grid, to: p.escrow, units: priceUnits, kind: "payment-lock", memo: `flexgrid ${round} pay-lock` },
    { from: p.agent, to: p.escrow, units: bond, kind: "bond-lock", memo: `flexgrid ${round} bond-lock` },
  ];
}

/** Release after verification: one transfer out of escrow, to the agent if verified, else to the grid. */
export function planSettlement(p: Parties, round: string, priceUnits: bigint, verified: boolean): Transfer {
  const total = priceUnits + bondFor(priceUnits);
  return verified
    ? { from: p.escrow, to: p.agent, units: total, kind: "settle", memo: `flexgrid ${round} settle` }
    : { from: p.escrow, to: p.grid, units: total, kind: "penalty", memo: `flexgrid ${round} penalty` };
}

/** Payouts above this need a human approval in the UI before escrow releases them. */
export function needsApproval(t: Transfer, thresholdUnits: bigint): boolean {
  return t.kind === "settle" && t.units > thresholdUnits;
}

/**
 * Send one FLEX transfer. `client` must have the sender as operator (it signs
 * and pays the fee). Returns the Hedera transaction id once the receipt is SUCCESS.
 */
export async function executeTransfer(client: Client, tokenId: string, t: Transfer): Promise<string> {
  if (t.units <= 0n) throw new Error("transfer amount must be positive");
  const resp = await new TransferTransaction()
    .addTokenTransfer(tokenId, t.from, -t.units)
    .addTokenTransfer(tokenId, t.to, t.units)
    .setTransactionMemo(t.memo.slice(0, 100))
    .execute(client);
  const receipt = await resp.getReceipt(client); // throws on non-SUCCESS status
  if (receipt.status.toString() !== "SUCCESS") throw new Error(`transfer failed: ${receipt.status}`);
  return resp.transactionId.toString();
}
