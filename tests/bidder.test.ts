import { describe, expect, it } from "vitest";
import { applyGuardrails, buildBidPrompt, decideBid, fallbackDecision, type BidContext, type BidDecision } from "@/lib/agents/bidder";
import { claudeBidder } from "@/lib/agents/llm";
import { device } from "@/lib/agents/fleet";
import { encodeEvent } from "@/lib/hcs/events";
import { bondFor } from "@/lib/hedera/escrow";

const ctx = (patch: Partial<BidContext> = {}): BidContext => ({
  round: "r1",
  ensName: "ev.flexgrid.eth",
  // Fixed test economics (not the fleet's), so these tests pin the guardrail arithmetic.
  device: { ...device("ev"), economics: { baseCostPerKWh: 0.9, maxBond: 5 } },
  need: {
    kW: 20,
    capUnits: 3700n,
    pricePerKWh: 1.48,
    start: new Date(Date.UTC(2030, 0, 15, 17)),
    end: new Date(Date.UTC(2030, 0, 15, 18)),
    signal: "carbon 245 g/kWh very high (live)",
  },
  feasibility: { maxKW: 11, costFloorPerKWh: 0.9, reasons: ["can shed up to 11 kW"] },
  hours: 1,
  balanceUnits: 1000n,
  recentClearingPerKWh: [],
  history: [],
  ...patch,
});
const ask = (kW: number, pricePerKWh: number): BidDecision => ({ bid: true, kW, pricePerKWh, reasoning: "test" });
const rules = (g: { guardrails: { rule: string }[] }) => g.guardrails.map((r) => r.rule);

describe("guardrails", () => {
  it("clamps kW to the mandate and price up to the cost floor", () => {
    const g = applyGuardrails(ask(15, 0.5), ctx());
    expect(g.bid).toEqual({ agent: "ev.flexgrid.eth", kW: 11, priceUnits: 990n });
    expect(rules(g)).toEqual(["mandate-max-kw", "cost-floor"]);
  });

  it("passes a sensible bid untouched", () => {
    const g = applyGuardrails(ask(10, 1.2), ctx());
    expect(g.bid?.priceUnits).toBe(1200n);
    expect(g.guardrails).toEqual([]);
  });

  it("lowers an over-budget price to fit the grid's cap", () => {
    const g = applyGuardrails(ask(11, 5), ctx());
    expect(g.pricePerKWh).toBe(3.36);
    expect(g.bid!.priceUnits).toBeLessThanOrEqual(3700n);
    expect(rules(g)).toEqual(["price-cap"]);
  });

  it("shrinks kW when even the cost floor would bust the budget", () => {
    const c = ctx({ need: { ...ctx().need, capUnits: 500n } });
    const g = applyGuardrails(ask(11, 1), c);
    expect(g.kW).toBe(5.5);
    expect(g.bid!.priceUnits).toBe(495n);
    expect(rules(g)).toEqual(["budget-cap", "price-cap"]);
  });

  it("shrinks kW until the bond fits the wallet", () => {
    const g = applyGuardrails(ask(11, 1.2), ctx({ balanceUnits: 100n }));
    expect(g.kW).toBe(8.3);
    expect(bondFor(g.bid!.priceUnits)).toBeLessThanOrEqual(100n);
    expect(rules(g)).toEqual(["bond-limit"]);
  });

  it("refuses to bid when the mandate allows nothing or the bid is tiny", () => {
    const zero = applyGuardrails(ask(5, 1), ctx({ feasibility: { maxKW: 0, costFloorPerKWh: 0.9, reasons: [] } }));
    expect(zero.bid).toBeNull();
    expect(rules(zero)).toEqual(["mandate"]);
    const tiny = applyGuardrails(ask(5, 1), ctx({ feasibility: { maxKW: 0.3, costFloorPerKWh: 0.9, reasons: [] } }));
    expect(tiny.bid).toBeNull();
    expect(rules(tiny)).toContain("min-size");
  });

  it("respects an LLM that sits the round out", () => {
    const g = applyGuardrails({ bid: false, kW: 0, pricePerKWh: 0, reasoning: "not worth it" }, ctx());
    expect(g.bid).toBeNull();
    expect(g.guardrails).toEqual([]);
  });

  it("never lets any decision break mandate, budget, floor or bond", () => {
    const kWs = [-1, 0, 0.2, 3, 7.77, 11, 50, Number.NaN];
    const prices = [-1, 0, 0.1, 0.9, 1.33, 4, 100];
    const caps = [100n, 500n, 3700n];
    const balances = [0n, 50n, 1000n];
    for (const kW of kWs)
      for (const p of prices)
        for (const capUnits of caps)
          for (const balanceUnits of balances) {
            const c = ctx({ need: { ...ctx().need, capUnits }, balanceUnits });
            const g = applyGuardrails(ask(kW, p), c);
            if (!g.bid) continue;
            expect(g.bid.kW).toBeLessThanOrEqual(c.feasibility.maxKW);
            expect(g.bid.kW).toBeGreaterThanOrEqual(0.5);
            expect(g.bid.priceUnits).toBeLessThanOrEqual(capUnits);
            expect(g.pricePerKWh).toBeGreaterThanOrEqual(c.feasibility.costFloorPerKWh);
            expect(bondFor(g.bid.priceUnits)).toBeLessThanOrEqual(balanceUnits < 500n ? balanceUnits : 500n);
          }
  });
});

describe("fallback and decideBid", () => {
  it("fallback sheds the safe maximum at cost plus margin, within the grid's price", () => {
    expect(fallbackDecision(ctx())).toMatchObject({ bid: true, kW: 11, pricePerKWh: 1.04 });
    const none = fallbackDecision(ctx({ feasibility: { maxKW: 0, costFloorPerKWh: 1, reasons: [] } }));
    expect(none.bid).toBe(false);
  });

  it("uses the LLM decision and logs guardrails", async () => {
    const r = await decideBid(ctx(), async () => ({ decision: ask(15, 1.3), model: "test-model" }));
    expect(r.decidedBy).toBe("llm");
    expect(r.bid).toEqual({ agent: "ev.flexgrid.eth", kW: 11, priceUnits: 1430n });
    expect(r.events.map((e) => e.t)).toEqual(["bid", "guardrail"]);
    for (const e of r.events) expect(() => encodeEvent(e)).not.toThrow();
  });

  it("falls back when the LLM throws or returns garbage", async () => {
    const thrown = await decideBid(ctx(), async () => {
      throw new Error("timeout");
    });
    expect(thrown.decidedBy).toBe("fallback");
    expect(thrown.llmError).toBe("timeout");
    expect(thrown.bid?.kW).toBe(11);
    const garbage = await decideBid(ctx(), async () => ({ decision: { bid: "yes" } as unknown as BidDecision, model: "m" }));
    expect(garbage.decidedBy).toBe("fallback");
  });

  it("logs an abstention as a zero bid", async () => {
    const r = await decideBid(ctx({ feasibility: { maxKW: 0, costFloorPerKWh: 1, reasons: [] } }));
    expect(r.bid).toBeNull();
    expect(r.events[0]).toMatchObject({ t: "bid", kW: 0, price: "0.00", decidedBy: "fallback" });
    expect(() => encodeEvent(r.events[0])).not.toThrow();
  });

  it("prompt carries limits and the delivery record", () => {
    const { system, user } = buildBidPrompt(ctx({ history: [true, false], recentClearingPerKWh: [1.1, 1.2] }));
    expect(system).toMatch(/hard limit/);
    expect(user).toMatch(/Safe maximum to shed: 11 kW/);
    expect(user).toMatch(/delivered, FAILED \(1 failure\)/);
    expect(user).toMatch(/1.1, 1.2/);
  });

  it("no API key means no LLM bidder", () => {
    expect(claudeBidder({ apiKey: "" })).toBeNull();
  });
});
