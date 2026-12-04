import { describe, expect, it } from "vitest";
import { hashSeed, mulberry32, rngFor } from "@/lib/sim/prng";
import { METER_SOURCE, SIM_PROFILES, simulateDelivery } from "@/lib/sim/meter";

describe("seeded PRNG", () => {
  it("is deterministic and in [0, 1)", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 1000; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it("different rounds or agents get different streams", () => {
    expect(hashSeed(42, "r-1", "ev")).not.toBe(hashSeed(42, "r-2", "ev"));
    expect(rngFor(42, "r-1", "ev")()).not.toBe(rngFor(42, "r-1", "boiler")());
  });
});

describe("simulated meter", () => {
  const base = { seed: 42, round: "r-1", agent: "ev", committedKW: 8, hours: 1 };

  it("labels every reading as simulated", () => {
    expect(simulateDelivery(base).source).toBe(METER_SOURCE);
    expect(METER_SOURCE).toBe("simulated-meter");
  });

  it("replays exactly from the same seed", () => {
    expect(simulateDelivery(base)).toEqual(simulateDelivery(base));
    expect(simulateDelivery({ ...base, seed: 43 })).not.toEqual(simulateDelivery(base));
  });

  it("never reports more reduction than the baseline", () => {
    for (let i = 0; i < 200; i++) {
      const r = simulateDelivery({ ...base, round: `r-${i}`, committedKW: 50 });
      expect(r.afterKWh).toBeGreaterThanOrEqual(0);
      expect(r.afterKWh).toBeLessThanOrEqual(r.beforeKWh);
    }
  });

  it("reliable devices mostly deliver; the workshop often does not", () => {
    const delivered = (agent: string, committedKW: number) => {
      let ok = 0;
      for (let i = 0; i < 400; i++) {
        const r = simulateDelivery({ seed: 7, round: `r-${i}`, agent, committedKW, hours: 1 });
        if (r.beforeKWh - r.afterKWh >= 0.9 * committedKW) ok++;
      }
      return ok / 400;
    };
    expect(delivered("boiler", 2)).toBeGreaterThan(0.9);
    expect(delivered("ev", 8)).toBeGreaterThan(0.9);
    const workshop = delivered("workshop", 10);
    expect(workshop).toBeLessThan(0.7);
    expect(workshop).toBeGreaterThan(0.3);
  });

  it("has a profile for every fleet device and rejects unknown ones", () => {
    expect(Object.keys(SIM_PROFILES).sort()).toEqual(["boiler", "ev", "heatpump", "workshop"]);
    expect(() => simulateDelivery({ ...base, agent: "toaster" })).toThrow();
    expect(() => simulateDelivery({ ...base, hours: 0 })).toThrow();
  });
});
