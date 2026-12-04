import { describe, expect, it } from "vitest";
import { dirtiestWindow, getCarbonForecast, parseCarbonApi, recordedCarbon, type CarbonPeriod } from "@/lib/data/carbon";
import { getWeather, meanTemp, parseOpenMeteo, recordedWeather } from "@/lib/data/weather";

const NOW = new Date(Date.UTC(2030, 0, 15, 16, 10)); // fixed clock for tests
const failingFetch = (async () => {
  throw new Error("offline");
}) as unknown as typeof fetch;

const periodsFrom = (values: number[], start = new Date(Date.UTC(2030, 0, 15, 16, 0))): CarbonPeriod[] =>
  values.map((v, i) => ({
    from: new Date(start.getTime() + i * 1_800_000),
    to: new Date(start.getTime() + (i + 1) * 1_800_000),
    gPerKWh: v,
    index: v > 200 ? "high" : "low",
  }));

describe("carbon forecast", () => {
  it("parses the API shape", () => {
    const p = parseCarbonApi({
      data: [{ from: "2030-01-15T16:00Z", to: "2030-01-15T16:30Z", intensity: { forecast: 210, actual: null, index: "high" } }],
    });
    expect(p[0]).toEqual({ from: new Date("2030-01-15T16:00Z"), to: new Date("2030-01-15T16:30Z"), gPerKWh: 210, index: "high" });
  });

  it("falls back to the recorded forecast, marked recorded and rebased to now", async () => {
    const f = await getCarbonForecast({ now: NOW, fetchImpl: failingFetch });
    expect(f.source).toBe("recorded");
    expect(f.periods.length).toBe(96);
    expect(f.periods[0].from.toISOString()).toBe("2030-01-15T16:00:00.000Z");
    expect(f.periods[1].from.getTime() - f.periods[0].from.getTime()).toBe(1_800_000);
  });

  it("uses live data when the API answers", async () => {
    const body = { data: periodsFrom([100, 120, 130, 140, 150]).map((p) => ({ from: p.from.toISOString(), to: p.to.toISOString(), intensity: { forecast: p.gPerKWh, actual: null, index: p.index } })) };
    const ok = (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
    const f = await getCarbonForecast({ now: NOW, fetchImpl: ok });
    expect(f.source).toBe("live");
    expect(f.periods).toHaveLength(5);
  });

  it("finds the dirtiest window of the requested length", () => {
    const periods = periodsFrom([100, 120, 250, 260, 110, 300, 90]);
    const w = dirtiestWindow(periods, 1, 24, NOW)!; // 2 half-hours
    expect(w.start.toISOString()).toBe("2030-01-15T17:00:00.000Z"); // 250+260 beats 110+300
    expect(w.end.toISOString()).toBe("2030-01-15T18:00:00.000Z");
    expect(w.avgGPerKWh).toBe(255);
  });

  it("ignores windows that already started and those beyond the lookahead", () => {
    // 16:00 999 | 16:30 999 | 17:00 100 | 17:30 120 | 18:00 130 | 18:30 999
    const periods = periodsFrom([999, 999, 100, 120, 130, 999]);
    const later = new Date(Date.UTC(2030, 0, 15, 17, 5)); // 16:00, 16:30 and 17:00 have started
    const w = dirtiestWindow(periods, 1, 0.5, later)!; // only windows starting 17:05..17:35 -> 17:30
    expect(w.start.toISOString()).toBe("2030-01-15T17:30:00.000Z");
    expect(w.avgGPerKWh).toBe(125);
    expect(dirtiestWindow(periods, 1, 0.01, later)).toBeNull();
  });

  it("recorded data has no absolute dates and covers 48 hours", () => {
    const r = recordedCarbon(NOW);
    expect(r.at(-1)!.to.getTime() - r[0].from.getTime()).toBe(48 * 3_600_000);
  });
});

describe("weather", () => {
  it("parses Open-Meteo UTC hours", () => {
    const h = parseOpenMeteo({ hourly: { time: ["2030-01-15T16:00", "2030-01-15T17:00"], temperature_2m: [4.5, null] } });
    expect(h).toEqual([{ time: new Date("2030-01-15T16:00:00Z"), tempC: 4.5 }]);
  });

  it("falls back to recorded weather", async () => {
    const w = await getWeather({ now: NOW, fetchImpl: failingFetch });
    expect(w.source).toBe("recorded");
    expect(w.hours[0].time.toISOString()).toBe("2030-01-15T16:00:00.000Z");
    expect(w.hours.length).toBe(recordedWeather(NOW).length);
  });

  it("averages the temperature over a window", () => {
    const hours = [0, 1, 2, 3].map((i) => ({ time: new Date(Date.UTC(2030, 0, 15, 16 + i)), tempC: [2, 4, 6, 8][i] }));
    expect(meanTemp(hours, new Date(Date.UTC(2030, 0, 15, 17)), new Date(Date.UTC(2030, 0, 15, 19)))).toBe(5);
  });
});
