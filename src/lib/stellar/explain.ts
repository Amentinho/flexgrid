/** Why a household's device was not picked, from the same figures the auction used. */
import type { Award, Bid, Need } from "../market/auction";

const UNITS_PER_CENT = 100_000n;

export function explainLoss(device: string, need: Need, bids: Bid[], award: Award, money: (tokenUnits: bigint) => string): string {
  const yours = bids.find((b) => b.agent === device);
  const lost = `Your ${device} did not win this round, so your wallet is not paid. Why: `;
  if (!yours) return `${lost}it made no offer, because there was nothing it could safely switch off in this window.`;
  const cost = (cents: bigint) => money(cents * UNITS_PER_CENT);
  const offer = `it offered ${yours.kW} kW for ${cost(yours.priceUnits)}`;
  const winners = award.winners.map((w) => w.agent).join(" and ");
  if (!winners) return `${lost}${offer}, which is more than the grid's budget of ${cost(need.capUnits)} for this round.`;
  const picked = `${winners} (${award.coveredKW} kW for ${cost(award.totalUnits)})`;
  if (award.status === "filled") return `${lost}${offer}, and ${picked} covered the whole ${need.kW} kW need more cheaply.`;
  return `${lost}${offer}. The budget of ${cost(need.capUnits)} could not buy the whole ${need.kW} kW, so the grid took the offers that cover the most: ${picked}. Adding or swapping in yours would have cost more than the budget or covered less.`;
}
