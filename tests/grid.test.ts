import { describe, expect, it } from "vitest";
import { DEFAULT_GRID_LIMITS, clampNeed, planNeed, priceForIntensity } from "@/lib/agents/grid";
import type { CarbonForecast } from "@/lib/data/carbon";
import { fromUnits } from "@/lib/hedera/escrow";

const NOW = new Date(Date.UTC(2030, 0, 15, 15, 50));
const forecast = (values: [number, string][], source: CarbonForecast["source"] = "live"): CarbonForecast => ({
  source,
  periods: values.map(([g, index], i) => ({
    from: new Date(Date.UTC(2030, 0, 15, 16) + i * 1_800_000),
    to: new Date(Date.UTC(2030, 0, 15, 16) + (i + 1) * 1_800_000),
    gPerKWh: g,
    index,
  })),
});

describe("grid agent planning", () => {
  it("targets the dirtiest hour and sizes need and cap from the carbon band", () => {
    const plan = planNeed(forecast([[120, "moderate"], [180, "high"], [240, "very high"], [250, "very high"], [150, "moderate"]]), NOW)!;
    expect(plan.window.start.toISOString()).toBe("2030-01-15T17:00:00.000Z");
    expect(plan.kW).toBe(25);
    expect(plan.pricePerKWh).toBe(1.48); // 245 g -> 1 + 95*0.005
    expect(fromUnits(plan.capUnits)).toBe("37.00"); // 25 kWh * 1.48
    expect(plan.signal).toBe("carbon 245 g/kWh very high (live)");
  });

  it("does not buy flexibility when the grid is clean", () => {
    expect(planNeed(forecast([[60, "low"], [50, "very low"], [70, "low"]]), NOW)).toBeNull();
  });

  it("says when it is working from recorded data", () => {
    const plan = planNeed(forecast([[200, "high"], [210, "high"]], "recorded"), NOW)!;
    expect(plan.signal).toMatch(/recorded/);
  });

  it("never exceeds the budget ceiling or kW limits", () => {
    const plan = planNeed(forecast([[600, "very high"], [600, "very high"]]), NOW, { ...DEFAULT_GRID_LIMITS, hours: 1, maxCapFlex: 30 })!;
    expect(Number(fromUnits(plan.capUnits))).toBeLessThanOrEqual(30);
    expect(clampNeed(100, 999, DEFAULT_GRID_LIMITS)).toEqual({ kW: 30, capFlex: 60 });
    expect(clampNeed(1, 5, DEFAULT_GRID_LIMITS)).toEqual({ kW: 5, capFlex: 5 });
  });

  it("price rises with intensity within bounds", () => {
    expect(priceForIntensity(150)).toBe(1);
    expect(priceForIntensity(50)).toBe(0.6);
    expect(priceForIntensity(1000)).toBe(2.5);
  });
});
