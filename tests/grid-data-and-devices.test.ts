import { describe, expect, it } from "vitest";
import { getGridSnapshot, parseDemandForecast, parseDemandOutturn, parseFrequency, parseSystemPrices, recordedGrid, type GridSnapshot } from "@/lib/data/elexon";
import { gridFactors, planNeed } from "@/lib/agents/grid";
import type { CarbonForecast } from "@/lib/data/carbon";
import { device } from "@/lib/agents/fleet";
import { simulateDeviceDelivery, drawChancePerHour } from "@/lib/sim/devices";
import { verifyDelivery } from "@/lib/market/verify";

const NOW = new Date(Date.UTC(2030, 0, 15, 15, 50));
const at = (h: number, m = 0) => new Date(Date.UTC(2030, 0, 15, h, m));

const snapshot = (over: Partial<{ hz: number; price: number; peakMW: number }> = {}): GridSnapshot => ({
  frequency: { hz: over.hz ?? 50, at: NOW, source: "live" },
  demand: { mw: 38000, at: NOW, source: "live" },
  forecast: {
    points: Array.from({ length: 48 }, (_, i) => {
      const start = new Date(at(16).getTime() + i * 1_800_000);
      const h = start.getUTCHours();
      return { start, mw: h >= 17 && h < 19 ? (over.peakMW ?? 44000) : 32000 };
    }),
    source: "live",
  },
  price: { gbpPerMWh: over.price ?? 100, at: NOW, source: "live" },
});

describe("Elexon parsers", () => {
  it("takes the latest frequency, demand and price, and the newest forecast per half hour", () => {
    expect(parseFrequency({ data: [{ measurementTime: "2030-01-15T15:49:45Z", frequency: 49.95 }, { measurementTime: "2030-01-15T15:50:00Z", frequency: 50.01 }] }).hz).toBe(50.01);
    expect(parseDemandOutturn([{ startTime: "2030-01-15T15:45:00Z", demand: 40000 }, { startTime: "2030-01-15T15:40:00Z", demand: 39000 }]).mw).toBe(40000);
    expect(parseSystemPrices({ data: [{ startTime: "2030-01-15T14:00:00Z", systemSellPrice: 80 }, { startTime: "2030-01-15T14:30:00Z", systemSellPrice: 95 }] }).gbpPerMWh).toBe(95);
    const fc = parseDemandForecast({
      data: [
        { startTime: "2030-01-15T17:00:00Z", nationalDemand: 41000, publishTime: "2030-01-15T10:00:00Z" },
        { startTime: "2030-01-15T17:00:00Z", nationalDemand: 42000, publishTime: "2030-01-15T12:00:00Z" },
        { startTime: "2030-01-15T16:30:00Z", nationalDemand: 40000, publishTime: "2030-01-15T12:00:00Z" },
      ],
    });
    expect(fc.map((p) => p.mw)).toEqual([40000, 42000]);
  });

  it("rejects empty payloads so the caller falls back", () => {
    expect(() => parseFrequency({ data: [] })).toThrow();
    expect(() => parseDemandForecast({ data: [] })).toThrow();
  });

  it("falls back per feed to the recording, labelled", async () => {
    const down = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    const g = await getGridSnapshot({ now: NOW, fetchImpl: down });
    expect([g.frequency.source, g.demand.source, g.forecast.source, g.price.source]).toEqual(["recorded", "recorded", "recorded", "recorded"]);
    expect(g.forecast.points[0].start.getTime()).toBeGreaterThanOrEqual(NOW.getTime() - 1_800_000);
    expect(recordedGrid(NOW).frequency.hz).toBeGreaterThan(49);
  });
});

describe("grid agent with live grid state", () => {
  const carbon: CarbonForecast = {
    source: "live",
    periods: Array.from({ length: 6 }, (_, i) => ({ from: new Date(at(16).getTime() + i * 1_800_000), to: new Date(at(16).getTime() + (i + 1) * 1_800_000), gPerKWh: i === 2 || i === 3 ? 240 : 150, index: i === 2 || i === 3 ? "very high" : "moderate" })),
  };

  it("buys more at peak demand and pays more when imbalance prices spike, within limits", () => {
    const base = planNeed(carbon, NOW)!;
    const peak = planNeed(carbon, NOW, undefined, snapshot({ peakMW: 44000, price: 300 }))!;
    expect(peak.window.start.toISOString()).toBe(base.window.start.toISOString());
    expect(peak.kW).toBeGreaterThan(base.kW);
    expect(peak.pricePerKWh).toBeGreaterThan(base.pricePerKWh);
    expect(peak.kW).toBeLessThanOrEqual(30);
    expect(Number(peak.capUnits)).toBeLessThanOrEqual(6000);
    expect(peak.signal).toMatch(/Hz/);
    expect(peak.why).toMatch(/imbalance price £300/);
  });

  it("factors are bounded and frequency only matters for windows starting soon", () => {
    const f = gridFactors(snapshot({ hz: 49.8, price: 5000, peakMW: 90000 }), at(17), at(18), NOW);
    expect(f.demand).toBeLessThanOrEqual(1.2);
    expect(f.price).toBe(1.3);
    expect(f.frequency).toBe(1.1);
    expect(gridFactors(snapshot({ hz: 49.8 }), at(23), at(24), NOW).frequency).toBe(1);
  });
});

describe("SIMULATED device delivery", () => {
  const win = (startH: number, hours: number, outdoorC = 8) => ({ start: at(startH), end: new Date(at(startH).getTime() + hours * 3_600_000), outdoorC });
  const sim = (label: string, round: string, kW: number, w = win(18, 1), seed = 42) =>
    simulateDeviceDelivery({ seed, round, device: device(label), window: w, committedKW: kW, now: at(16) });

  it("is deterministic and labelled simulated, and never reduces more than the baseline", () => {
    expect(sim("ev", "r1", 11)).toEqual(sim("ev", "r1", 11));
    for (const label of ["ev", "heatpump", "boiler", "workshop"]) {
      const r = sim(label, "r9", 50);
      expect(r.source).toBe("simulated-meter");
      expect(r.afterKWh).toBeGreaterThanOrEqual(0);
      expect(r.cause.length).toBeGreaterThan(0);
    }
  });

  it("a visitor's owner event makes the device under-deliver, replayably, and leaves other rounds unchanged", () => {
    let byVisitor = 0;
    for (const label of ["ev", "heatpump", "boiler", "workshop"]) {
      const kW = label === "workshop" ? 12 : label === "ev" ? 11 : 3;
      const ev = simulateDeviceDelivery({ seed: 7, round: "r5", device: device(label), window: win(18, 1, 14), committedKW: kW, now: at(16), ownerEvent: true });
      // the visitor's event ends the shed at 15–60% of the window, unless the model's own override came first
      if (/visitor event/.test(ev.cause)) byVisitor++;
      expect(ev.shedMinutes).toBeLessThanOrEqual(36);
      expect(verifyDelivery(kW, 1, ev).ok).toBe(false);
      expect(simulateDeviceDelivery({ seed: 7, round: "r5", device: device(label), window: win(18, 1, 14), committedKW: kW, now: at(16), ownerEvent: true })).toEqual(ev);
    }
    expect(byVisitor).toBeGreaterThanOrEqual(3);
    expect(simulateDeviceDelivery({ seed: 42, round: "r1", device: device("ev"), window: win(18, 1), committedKW: 11, now: at(16), ownerEvent: false })).toEqual(sim("ev", "r1", 11));
  });

  it("heat pump holds a mild evening but the thermostat takes over in a freeze", () => {
    const mild = sim("heatpump", "r1", 5, win(18, 1, 14));
    expect(mild.shedMinutes).toBe(60);
    const freeze = simulateDeviceDelivery({ seed: 42, round: "r1", device: device("heatpump"), window: win(18, 3, -8), committedKW: 5, now: at(16) });
    expect(freeze.shedMinutes).toBeLessThan(180);
    expect(freeze.cause).toMatch(/thermostat|occupant/);
  });

  it("reliability differs by device over many rounds (workshop worst, EV and boiler best)", () => {
    const rate = (label: string, kW: number) => {
      let ok = 0;
      for (let i = 0; i < 400; i++) {
        const r = sim(label, `r${i}`, kW);
        if (verifyDelivery(kW, 1, r).ok) ok++;
      }
      return ok / 400;
    };
    const ws = rate("workshop", 12);
    const ev = rate("ev", 11);
    const boiler = rate("boiler", 3);
    expect(ws).toBeLessThan(0.75);
    expect(ev).toBeGreaterThan(0.9);
    expect(boiler).toBeGreaterThan(0.75);
    expect(ws).toBeLessThan(boiler);
  });

  it("showers are likelier in the morning and evening", () => {
    expect(drawChancePerHour(7)).toBeGreaterThan(drawChancePerHour(13));
    expect(drawChancePerHour(19)).toBeGreaterThan(drawChancePerHour(2));
  });
});
