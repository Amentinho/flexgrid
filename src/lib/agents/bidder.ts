import { z } from "zod";
import type { Bid } from "../market/auction";
import { bondFor, fromUnits, toUnits } from "../hedera/escrow";
import type { FlexEvent } from "../hcs/events";
import type { Device } from "./fleet";
import type { Feasibility } from "./feasibility";

/**
 * Load agent bidding. The LLM proposes a bid in plain terms (kW, FLEX per kWh, reasoning);
 * deterministic guardrails then enforce the owner's mandate and budget. The LLM can make
 * a bid smaller or pricier, never unsafe: every clamp is recorded and logged to HCS.
 * If the LLM is unavailable, refuses or times out, a rule-based fallback bids instead.
 */

export const bidDecisionSchema = z.object({
  bid: z.boolean().describe("true to bid this round, false to sit it out"),
  kW: z.number().describe("kW of load to shed during the window"),
  pricePerKWh: z.number().describe("asking price in FLEX per kWh shifted"),
  reasoning: z.string().describe("one or two short sentences explaining the decision"),
});
export type BidDecision = z.infer<typeof bidDecisionSchema>;

export interface BidContext {
  round: string;
  ensName: string;
  device: Device;
  need: { kW: number; capUnits: bigint; pricePerKWh: number; start: Date; end: Date; signal: string };
  feasibility: Feasibility;
  hours: number;
  /** FLEX the agent holds for bonds, smallest units. */
  balanceUnits: bigint;
  /** Recent clearing prices in FLEX/kWh, newest last. */
  recentClearingPerKWh: number[];
  /** Own delivery record in recent awarded rounds, newest last (true = delivered). */
  history: boolean[];
}

export interface Guardrail {
  rule: string;
  from: string;
  to: string;
}

export interface GuardedBid {
  bid: Bid | null;
  kW: number;
  pricePerKWh: number;
  guardrails: Guardrail[];
}

export const MIN_BID_KW = 0.5;
const FALLBACK_MARKUP = 1.15;

const floor1 = (x: number) => Math.floor(x * 10 + 1e-9) / 10;
const floor2 = (x: number) => Math.floor(x * 100 + 1e-9) / 100;
const ceil2 = (x: number) => Math.ceil(x * 100 - 1e-9) / 100;
const unitsFor = (pricePerKWh: number, kW: number, hours: number) => BigInt(Math.round(pricePerKWh * kW * hours * 100));

/** Pure: clamp an LLM (or fallback) decision to what the mandate, the need and the wallet allow. */
export function applyGuardrails(d: BidDecision, ctx: BidContext): GuardedBid {
  const rails: Guardrail[] = [];
  const none = (rule: string, from: string): GuardedBid => ({
    bid: null,
    kW: 0,
    pricePerKWh: 0,
    guardrails: [...rails, { rule, from, to: "no bid" }],
  });
  if (!d.bid) return { bid: null, kW: 0, pricePerKWh: 0, guardrails: [] };

  const { feasibility: f, need, hours } = ctx;
  if (f.maxKW <= 0) return none("mandate", `${d.kW} kW`);
  if (!Number.isFinite(d.kW) || d.kW <= 0) return none("invalid-kw", String(d.kW));
  if (!Number.isFinite(d.pricePerKWh) || d.pricePerKWh <= 0) return none("invalid-price", String(d.pricePerKWh));

  let kW = floor1(d.kW);
  if (kW > f.maxKW) {
    rails.push({ rule: "mandate-max-kw", from: `${kW} kW`, to: `${f.maxKW} kW` });
    kW = f.maxKW;
  }
  if (kW > need.kW) {
    rails.push({ rule: "need-size", from: `${kW} kW`, to: `${need.kW} kW` });
    kW = need.kW;
  }

  let price = ceil2(d.pricePerKWh);
  if (price < f.costFloorPerKWh) {
    rails.push({ rule: "cost-floor", from: `${price}/kWh`, to: `${f.costFloorPerKWh}/kWh` });
    price = f.costFloorPerKWh;
  }

  // Budget: even at the cost floor the total must fit the grid's cap; shrink kW if not.
  const cap = Number(need.capUnits) / 100;
  if (f.costFloorPerKWh * kW * hours > cap) {
    const fit = floor1(cap / (f.costFloorPerKWh * hours));
    rails.push({ rule: "budget-cap", from: `${kW} kW`, to: `${fit} kW` });
    kW = fit;
  }
  if (kW > 0 && price * kW * hours > cap) {
    const fit = Math.max(f.costFloorPerKWh, floor2(cap / (kW * hours)));
    rails.push({ rule: "price-cap", from: `${price}/kWh`, to: `${fit}/kWh` });
    price = fit;
  }

  // Bond: 10% of the price must fit the owner's bond limit and the wallet.
  const bondLimit = [toUnits(ctx.device.economics.maxBond.toFixed(2)), ctx.balanceUnits].reduce((a, b) => (a < b ? a : b));
  const before = kW;
  while (kW > 0 && bondFor(unitsFor(price, kW, hours)) > bondLimit) kW = floor1(kW - 0.1);
  if (kW !== before) rails.push({ rule: "bond-limit", from: `${before} kW`, to: `${kW} kW` });

  if (kW < MIN_BID_KW) return none("min-size", `${kW} kW`);

  let priceUnits = unitsFor(price, kW, hours);
  if (priceUnits > need.capUnits) priceUnits = need.capUnits; // rounding guard
  return { bid: { agent: ctx.ensName, kW, priceUnits }, kW, pricePerKWh: price, guardrails: rails };
}

/** Rule-based bid used when the LLM is not available: shed what is safe at cost plus a margin. */
export function fallbackDecision(ctx: BidContext): BidDecision {
  const f = ctx.feasibility;
  if (f.maxKW < MIN_BID_KW) return { bid: false, kW: 0, pricePerKWh: 0, reasoning: "Fallback: nothing safe to shed." };
  const price = Math.max(f.costFloorPerKWh, Math.min(ctx.need.pricePerKWh, ceil2(f.costFloorPerKWh * FALLBACK_MARKUP)));
  return {
    bid: true,
    kW: Math.min(f.maxKW, ctx.need.kW),
    pricePerKWh: price,
    reasoning: `Fallback: shed the safe maximum at cost floor ${f.costFloorPerKWh} plus margin.`,
  };
}

/** Pure: the prompt the LLM sees. Private costs are shared with the agent's own LLM only. */
export function buildBidPrompt(ctx: BidContext): { system: string; user: string } {
  const { device: d, need, feasibility: f } = ctx;
  const failures = ctx.history.filter((ok) => !ok).length;
  const system = [
    `You are the bidding agent for "${d.title}" (${ctx.ensName}) in a demand-flexibility market.`,
    "Money is FLEX, a test token valued notionally at 1 euro (no real value); prices are per kWh shifted.",
    "The grid runs a pay-as-bid reverse auction: the cheapest set of bids that covers its need wins, all-or-nothing per bid.",
    "If you win you must actually shed that load. Delivering under 90% forfeits your bond (10% of your price) and the payment.",
    "Two failures in three awarded rounds gets you removed from the fleet.",
    "Your owner's mandate is a hard limit. Never bid above the safe maximum or below your cost floor; such bids are clamped anyway.",
    "Aim to win profitably: price above your cost floor, below the grid's willingness to pay, aware of recent clearing prices.",
    "Bid less than the maximum if your delivery record is weak. Sit out if bidding is not worth it.",
  ].join("\n");
  const user = [
    `Owner: ${d.owner}`,
    `Grid need: ${need.kW} kW from ${need.start.toISOString()} to ${need.end.toISOString()} (${ctx.hours} h).`,
    `Grid budget: at most ${fromUnits(need.capUnits)} FLEX in total, about ${need.pricePerKWh} FLEX/kWh. Signal: ${need.signal}.`,
    `Safe maximum to shed: ${f.maxKW} kW. Your cost floor: ${f.costFloorPerKWh} FLEX/kWh.`,
    `Why: ${f.reasons.join("; ")}.`,
    `Bond limit: ${d.economics.maxBond} FLEX. Wallet: ${fromUnits(ctx.balanceUnits)} FLEX.`,
    `Recent clearing prices (FLEX/kWh): ${ctx.recentClearingPerKWh.length ? ctx.recentClearingPerKWh.join(", ") : "none yet"}.`,
    `Your record in recent awarded rounds: ${ctx.history.length ? ctx.history.map((ok) => (ok ? "delivered" : "FAILED")).join(", ") : "no awards yet"} (${failures} failure${failures === 1 ? "" : "s"}).`,
    "Decide your bid.",
  ].join("\n");
  return { system, user };
}

/** An LLM bidder: returns a decision and the model that made it, or throws. */
export type BidLLM = (prompt: { system: string; user: string }) => Promise<{ decision: BidDecision; model: string }>;

export interface BidResult extends GuardedBid {
  decidedBy: "llm" | "fallback";
  model?: string;
  reasoning: string;
  /** Set when the LLM was tried and failed. */
  llmError?: string;
  events: FlexEvent[];
}

export async function decideBid(ctx: BidContext, llm?: BidLLM): Promise<BidResult> {
  let decision: BidDecision | null = null;
  let model: string | undefined;
  let llmError: string | undefined;
  if (llm) {
    try {
      const out = await llm(buildBidPrompt(ctx));
      decision = bidDecisionSchema.parse(out.decision);
      model = out.model;
    } catch (e) {
      llmError = e instanceof Error ? e.message : String(e);
    }
  }
  const decidedBy = decision ? "llm" : "fallback";
  decision ??= fallbackDecision(ctx);
  const guarded = applyGuardrails(decision, ctx);

  const events: FlexEvent[] = [
    {
      v: 1,
      round: ctx.round,
      t: "bid",
      agent: ctx.ensName,
      kW: guarded.kW,
      price: fromUnits(guarded.bid?.priceUnits ?? 0n),
      decidedBy,
      ...(model ? { model } : {}),
      why: decision.reasoning,
    },
    ...guarded.guardrails.map((g): FlexEvent => ({ v: 1, round: ctx.round, t: "guardrail", agent: ctx.ensName, ...g })),
  ];
  return { ...guarded, decidedBy, model, reasoning: decision.reasoning, llmError, events };
}
