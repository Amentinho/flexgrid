/**
 * The auction works in hundredths of a FLEX (1 FLEX is notionally 1 euro). On Stellar the same prices are
 * paid in EURC: 7-decimal units, per kWh, so the contract can pay `kWh x price`.
 */
import { UNITS } from "./config";

export const UNITS_PER_CENT = UNITS / 100n;

export const committedWh = (kW: number, hours: number) => BigInt(Math.round(kW * hours * 1000));

/** A winning bid (total price for its energy) as a price per kWh, rounded down. */
export const pricePerKWh = (priceCents: bigint, wh: bigint) => (priceCents * UNITS_PER_CENT * 1000n) / wh;

/** The contract's formula: `price x min(saved, committed)`, rounded down. */
export const payout = (price: bigint, savedWh: bigint, committed: bigint) => (price * (savedWh < committed ? savedWh : committed)) / 1000n;

export function formatToken(units: bigint, places = 2): string {
  const s = (units < 0n ? -units : units).toString().padStart(8, "0");
  const whole = s.slice(0, -7);
  const frac = s.slice(-7, s.length - 7 + places);
  return `${units < 0n ? "-" : ""}${whole}${places ? `.${frac}` : ""}`;
}
