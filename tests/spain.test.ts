import { describe, expect, it } from "vitest";
import { getSpainGrid, parseReeDailyIntensity, parseReeDemand, parseReePrices, recordedSpain, type SpainGrid } from "@/lib/data/ree";
import { bandForRatio, planNeedSpain, priciestWindow, spainPricePerKWh, SPAIN_GRID_LIMITS } from "@/lib/agents/grid";
import { fromUnits } from "@/lib/hedera/escrow";
import { FLEET } from "@/lib/agents/fleet";
import { recordedWeather } from "@/lib/data/weather";

const NOW = new Date(Date.UTC(2030, 0, 15, 15, 50));
const q = (i: number) => new Date(Date.UTC(2030, 0, 15, 16) + i * 900_000);

/** 15-minute prices from 16:00 UTC: €100, with a €250 peak 18:00–19:00. */
const grid = (peak = 250, base = 100): SpainGrid => ({
  prices: { points: Array.from({ length: 96 }, (_, i) => ({ start: q(i), eurPerMWh: i >= 8 && i < 12 ? peak : base })), source: "live" },
  demand: { mw: 30000, at: NOW, source: "live" },
  forecast: { points: Array.from({ length: 32 }, (_, i) => ({ start: q(i), mw: i >= 8 && i < 12 ? 36000 : 30000 })), source: "live" },
  carbon: { gPerKWh: 200, source: "live" },
});

describe("REE parsers", () => {
  const ree = (title: string, values: [string, number][]) => ({ included: [{ attributes: { title, values: values.map(([datetime, value]) => ({ datetime, value })) } }] });

  it("reads spot prices, demand and a daily CO2 intensity", () => {
    const p = parseReePrices(ree("Spot market price", [["2030-01-15T18:15:00.000+01:00", 120], ["2030-01-15T18:00:00.000+01:00", 110], ["2030-01-15T18:30:00.000+01:00", 130], ["2030-01-15T18:45:00.000+01:00", 140]]));
    expect(p.map((x) => x.eurPerMWh)).toEqual([110, 120, 130, 140]);
    expect(p[0].start.toISOString()).toBe("2030-01-15T17:00:00.000Z");
    const d = parseReeDemand(
      { included: [...ree("Real", [["2030-01-15T16:45:00.000+01:00", 31000]]).included, ...ree("Forecasted", [["2030-01-15T17:00:00.000+01:00", 32000], ["2030-01-15T17:05:00.000+01:00", 32100], ["2030-01-15T17:15:00.000+01:00", 32500]]).included] },
      new Date(Date.UTC(2030, 0, 15, 15, 50)),
    );
    expect(d.demand.mw).toBe(31000);
    expect(d.forecast.map((x) => x.mw)).toEqual([32000, 32500]);
    const g = parseReeDailyIntensity(ree("Total tCO2 eq.", [["2030-01-14T00:00:00.000+01:00", 160000]]), ree("Total generation", [["2030-01-14T00:00:00.000+01:00", 800000]]));
    expect(g).toBe(200);
  });

  it("falls back per feed to a labelled recording", async () => {
    const down = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    const g = await getSpainGrid({ now: NOW, fetchImpl: down });
    expect([g.prices.source, g.demand.source, g.forecast.source, g.carbon.source]).toEqual(["recorded", "recorded", "recorded", "recorded"]);
    expect(g.prices.points[0].start.getTime()).toBeGreaterThanOrEqual(NOW.getTime() - 900_000);
    expect(recordedSpain(NOW).carbon.gPerKWh).toBeGreaterThan(50);
    expect(recordedWeather(NOW).length).toBeGreaterThan(12);
  });
});

describe("grid agent in Spain (euros)", () => {
  it("targets the priciest hour and pays the spread plus carbon value", () => {
    const w = priciestWindow(grid().prices.points, 1, 24, NOW)!;
    expect(w.start.toISOString()).toBe("2030-01-15T18:00:00.000Z");
    expect(w.peak).toBe(250);
    const plan = planNeedSpain(grid(), NOW)!;
    expect(plan.window.start.toISOString()).toBe("2030-01-15T18:00:00.000Z");
    expect(plan.window.peakIndex).toBe("very high");
    // spread (250 - 106.25)/1000 = 0.144 + 200 g * €80/t = 0.016 -> 0.16 €/kWh
    expect(plan.pricePerKWh).toBe(0.16);
    expect(plan.kW).toBe(29.3); // 25 kW x 1.17 (window demand vs forecast average)
    expect(fromUnits(plan.capUnits)).toBe("4.68"); // 25 x 1.17 x 0.16
    expect(plan.signal).toMatch(/ES spot €250\/MWh/);
  });

  it("buys nothing when prices are flat, and stays within the budget ceiling", () => {
    expect(planNeedSpain(grid(100), NOW)).toBeNull();
    const plan = planNeedSpain(grid(5000), NOW)!;
    expect(plan.pricePerKWh).toBe(0.4);
    expect(Number(fromUnits(plan.capUnits))).toBeLessThanOrEqual(SPAIN_GRID_LIMITS.maxCapFlex);
    expect(bandForRatio(1.05)).toBeNull();
    expect(spainPricePerKWh(100, 100, 0)).toBe(0.02);
  });

  it("every device's cost floor sits below a typical Spanish willingness to pay", () => {
    const typical = spainPricePerKWh(230, 170, 190); // about 0.08 €/kWh
    for (const d of FLEET) expect(d.economics.baseCostPerKWh).toBeLessThan(typical);
  });

  it("the recorded day still yields a need for forced demo rounds", () => {
    expect(planNeedSpain(recordedSpain(NOW), NOW)).not.toBeNull();
  });
});
