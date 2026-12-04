import { describe, expect, it } from "vitest";
import { FLEET, device, type Device } from "@/lib/agents/fleet";
import { assessFeasibility, nextHourUTC, urgencyMultiplier } from "@/lib/agents/feasibility";

const at = (h: number, m = 0) => new Date(Date.UTC(2030, 0, 15, h, m));
const win = (startH: number, hours: number, outdoorC = 5) => ({ start: at(startH), end: new Date(at(startH).getTime() + hours * 3_600_000), outdoorC });
const withMandate = (label: string, patch: object): Device => {
  const d = device(label);
  return { ...d, mandate: { ...d.mandate, ...patch } as Device["mandate"] };
};

describe("EV mandate: car charged by the deadline", () => {
  it("can shed the whole charger when there is plenty of time", () => {
    const f = assessFeasibility(device("ev"), win(18, 1), at(16));
    expect(f.maxKW).toBe(11);
  });

  it("can shed only part when the night is short", () => {
    // need 30 kWh, deadline 07:00, now 03:00 -> 4 h total, 3 h outside a 1 h window = 33 kWh capacity... still enough
    // make it tight: need 40 kWh -> outside 33 kWh, so the window must deliver 7 kWh -> shed at most 4 kW
    const ev = withMandate("ev", { socKWh: 12, targetKWh: 52 });
    const f = assessFeasibility(ev, win(4, 1), at(3));
    expect(f.maxKW).toBe(4);
  });

  it("never sheds if the window ends after the deadline", () => {
    expect(assessFeasibility(device("ev"), win(6, 2), at(5)).maxKW).toBe(0);
  });

  it("the shed amount it reports always leaves enough energy by the deadline", () => {
    for (let now = 0; now < 6; now++) {
      for (let soc = 0; soc <= 52; soc += 4) {
        const ev = withMandate("ev", { socKWh: soc });
        const w = win(now + 0.5 > 6 ? 6 : now + 1, 1);
        if (w.end > at(7)) continue;
        const f = assessFeasibility(ev, w, at(now));
        const hoursToDeadline = 7 - now;
        const charged = (11 - f.maxKW) * 1 + 11 * (hoursToDeadline - 1);
        expect(soc + charged + 1e-9).toBeGreaterThanOrEqual(Math.min(52, soc + 11 * hoursToDeadline));
      }
    }
  });
});

describe("heat pump mandate: comfort band", () => {
  it("can switch off fully on a mild evening", () => {
    expect(assessFeasibility(device("heatpump"), win(18, 1, 12), at(16)).maxKW).toBe(5);
  });

  it("can shed less when it is freezing outside", () => {
    // gap 21.5 - (-5) = 26.5; fully off for 2h drops 0.08*26.5*2 = 4.24 °C; headroom 2.5 -> f = 0.59
    const f = assessFeasibility(device("heatpump"), win(18, 2, -5), at(16));
    expect(f.maxKW).toBe(2.9);
    expect(f.costFloorPerKWh).toBeGreaterThan(device("heatpump").economics.baseCostPerKWh);
  });

  it("cannot shed at the comfort floor", () => {
    const hp = withMandate("heatpump", { indoorC: 19 });
    expect(assessFeasibility(hp, win(18, 1), at(16)).maxKW).toBe(0);
  });
});

describe("boiler and workshop", () => {
  it("boiler sheds fully if the tank stays above the floor", () => {
    expect(assessFeasibility(device("boiler"), win(18, 2), at(16)).maxKW).toBe(3);
    const cool = withMandate("boiler", { tankC: 52 });
    expect(assessFeasibility(cool, win(18, 2), at(16)).maxKW).toBe(0); // 52 - 3 = 49 < 50
  });

  it("workshop never sheds during a booked job", () => {
    expect(assessFeasibility(device("workshop"), win(9, 1), at(7)).maxKW).toBe(0);
    expect(assessFeasibility(device("workshop"), win(15, 2), at(7)).maxKW).toBe(0); // overlaps 13-16
    expect(assessFeasibility(device("workshop"), win(17, 1), at(7)).maxKW).toBe(12);
  });
});

describe("helpers", () => {
  it("urgency premium rises as slack falls", () => {
    expect(urgencyMultiplier(5)).toBe(1);
    expect(urgencyMultiplier(2)).toBe(1.75);
    expect(urgencyMultiplier(0.5)).toBe(2.5);
  });

  it("next occurrence of an hour", () => {
    expect(nextHourUTC(at(16), 7).toISOString()).toBe("2030-01-16T07:00:00.000Z");
    expect(nextHourUTC(at(5), 7).toISOString()).toBe("2030-01-15T07:00:00.000Z");
  });

  it("every fleet device gets reasons and a positive cost floor", () => {
    for (const d of FLEET) {
      const f = assessFeasibility(d, win(18, 1), at(16));
      expect(f.reasons.length).toBeGreaterThan(0);
      expect(f.costFloorPerKWh).toBeGreaterThan(0);
      expect(f.maxKW).toBeGreaterThanOrEqual(0);
    }
  });
});
