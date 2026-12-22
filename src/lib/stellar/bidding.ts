/**
 * Load agents bidding on the STELLAR market. The guardrails, fallback rule and auction are the same code as the
 * Hedera market; only the terms differ (paid per kWh saved, no bond, no 90% rule), so the prompt is its own.
 */
import { applyGuardrails, bidDecisionSchema, fallbackDecision, type BidContext, type BidDecision, type BidLLM, type GuardedBid } from "../agents/bidder";

export function stellarBidPrompt(ctx: BidContext): { system: string; user: string } {
  const { device: d, need, feasibility: f } = ctx;
  const euros = (Number(need.capUnits) / 100).toFixed(2);
  return {
    system: [
      `You are the bidding agent for "${d.title}" (${ctx.ensName}) in a demand-flexibility market.`,
      "Prices are in EURC (testnet, no real value) per kWh shifted.",
      "The grid runs a pay-as-bid reverse auction: the cheapest set of bids that covers its need wins, all-or-nothing per bid.",
      "If you win you are paid your price for each kWh a SIMULATED meter shows you saved, never more than you offered. There is no bond and no penalty.",
      "Your owner's mandate is a hard limit. Never bid above the safe maximum or below your cost floor; such bids are clamped anyway.",
      "Aim to win profitably: price above your cost floor, below the grid's willingness to pay. Sit out if bidding is not worth it.",
    ].join("\n"),
    user: [
      `Owner: ${d.owner}`,
      `Grid need: ${need.kW} kW from ${need.start.toISOString()} to ${need.end.toISOString()} (${ctx.hours} h).`,
      `Grid budget: at most ${euros} EURC in total, about ${need.pricePerKWh} per kWh. Signal: ${need.signal}.`,
      `Safe maximum to shed: ${f.maxKW} kW. Your cost floor: ${f.costFloorPerKWh} per kWh.`,
      `Why: ${f.reasons.join("; ")}.`,
      "Decide your bid.",
    ].join("\n"),
  };
}

export interface StellarBid extends GuardedBid {
  decidedBy: "llm" | "fallback";
  reasoning: string;
}

export async function decideStellarBid(ctx: BidContext, llm?: BidLLM | null): Promise<StellarBid> {
  let decision: BidDecision | null = null;
  if (llm) decision = await llm(stellarBidPrompt(ctx)).then((o) => bidDecisionSchema.parse(o.decision)).catch(() => null);
  const decidedBy = decision ? "llm" : "fallback";
  decision ??= fallbackDecision(ctx);
  return { ...applyGuardrails(decision, ctx), decidedBy, reasoning: decision.reasoning };
}
