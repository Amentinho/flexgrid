import recorded from "../../../data/fixtures/grid-ree.json";
import type { FeedSource } from "./elexon";

/**
 * Live state of the Spanish electricity system from Red Eléctrica's public REData API
 * (apidatos.ree.es, no key needed):
 *  - day-ahead spot price, 15-minute resolution, today and (after ~13:00 CET) tomorrow, €/MWh;
 *  - peninsular demand, real and forecast, 5-minute resolution, MW;
 *  - CO2 intensity: REE publishes emissions and generation per DAY only (the hourly
 *    time_trunc is rejected for these widgets), so we use the latest daily average.
 * Each feed falls back on its own to a short date-free recording, labelled "recorded".
 * Source: https://www.ree.es/en/apidatos
 */

const API = "https://apidatos.ree.es/en/datos";

export interface SpainGrid {
  /** Day-ahead spot price, one point per 15 minutes, €/MWh. */
  prices: { points: { start: Date; eurPerMWh: number }[]; source: FeedSource };
  demand: { mw: number; at: Date; source: FeedSource };
  /** REE demand forecast from now on (5-minute points thinned to 15 minutes). */
  forecast: { points: { start: Date; mw: number }[]; source: FeedSource };
  /** Daily average CO2 intensity of generation, gCO2/kWh. */
  carbon: { gPerKWh: number; source: FeedSource };
}

interface ReeSeries {
  included?: { type?: string; attributes: { title: string; values: { value: number; datetime: string }[] } }[];
}

const series = (json: ReeSeries, title: string) => json.included?.find((i) => i.attributes.title === title)?.attributes.values ?? [];

// ---- pure parsers (tested) ----

export function parseReePrices(json: ReeSeries) {
  const points = series(json, "Spot market price")
    .map((v) => ({ start: new Date(v.datetime), eurPerMWh: v.value }))
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  if (points.length < 4) throw new Error("no spot prices");
  return points;
}

export function parseReeDemand(json: ReeSeries, now: Date) {
  const real = series(json, "Real");
  const last = real[real.length - 1];
  if (!last) throw new Error("no real demand");
  const points = series(json, "Forecasted")
    .map((v) => ({ start: new Date(v.datetime), mw: v.value }))
    .filter((p) => p.start.getUTCMinutes() % 15 === 0 && p.start.getTime() >= now.getTime() - 900_000)
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  return { demand: { mw: last.value, at: new Date(last.datetime) }, forecast: points };
}

/** Latest day with both totals: tCO2 / MWh * 1000 = g/kWh. */
export function parseReeDailyIntensity(emissions: ReeSeries, generation: ReeSeries): number {
  const t = series(emissions, "Total tCO2 eq.");
  const g = series(generation, "Total generation");
  for (let i = t.length - 1; i >= 0; i--) {
    const day = t[i].datetime.slice(0, 10);
    const gen = g.find((v) => v.datetime.slice(0, 10) === day);
    if (gen && gen.value > 0 && t[i].value > 0) return Math.round((t[i].value / gen.value) * 1000);
  }
  throw new Error("no daily emissions");
}

// ---- recorded fallback (offsets relative to now, no dates) ----

export function recordedSpain(now = new Date()): SpainGrid {
  const q = new Date(Math.floor(now.getTime() / 900_000) * 900_000);
  const at = (min: number) => new Date(q.getTime() + min * 60_000);
  return {
    prices: { points: recorded.prices.map((p) => ({ start: at(p.offsetMin), eurPerMWh: p.eurPerMWh })), source: "recorded" },
    demand: { mw: recorded.demandMW, at: at(-10), source: "recorded" },
    forecast: { points: recorded.forecast.map((p) => ({ start: at(p.offsetMin), mw: p.mw })), source: "recorded" },
    carbon: { gPerKWh: recorded.carbonGPerKWh, source: "recorded" },
  };
}

// ---- live fetch ----

const day = (d: Date) => d.toISOString().slice(0, 10);

export async function getSpainGrid(opts: { now?: Date; fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<SpainGrid> {
  const now = opts.now ?? new Date();
  const f = opts.fetchImpl ?? fetch;
  const get = async (path: string, from: Date, to: Date, trunc: "hour" | "day") => {
    const url = `${API}/${path}?start_date=${day(from)}T00:00&end_date=${day(to)}T23:59&time_trunc=${trunc}`;
    const res = await f(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(opts.timeoutMs ?? 8000) });
    if (!res.ok) throw new Error(`ree ${res.status} ${path}`);
    return (await res.json()) as ReeSeries;
  };
  const fb = recordedSpain(now);
  const tomorrow = new Date(now.getTime() + 86_400_000);
  const yesterday = new Date(now.getTime() - 86_400_000);
  const [prices, demand, carbon] = await Promise.all([
    get("mercados/precios-mercados-tiempo-real", now, tomorrow, "hour")
      .then((j) => ({ points: parseReePrices(j), source: "live" as const }))
      .catch(() => fb.prices),
    get("demanda/demanda-tiempo-real", now, tomorrow, "hour")
      .then((j) => parseReeDemand(j, now))
      .then((d) => ({ demand: { ...d.demand, source: "live" as const }, forecast: { points: d.forecast, source: "live" as const } }))
      .catch(() => ({ demand: fb.demand, forecast: fb.forecast })),
    Promise.all([
      get("generacion/no-renovables-detalle-emisiones-CO2", yesterday, now, "day"),
      get("generacion/estructura-generacion", yesterday, now, "day"),
    ])
      .then(([e, g]) => ({ gPerKWh: parseReeDailyIntensity(e, g), source: "live" as const }))
      .catch(() => fb.carbon),
  ]);
  return { prices, demand: demand.demand, forecast: demand.forecast, carbon };
}

export function describeSpain(g: SpainGrid): string {
  const tag = (s: FeedSource) => (s === "live" ? "" : " rec");
  const nowPrice = g.prices.points.filter((p) => p.start.getTime() <= g.demand.at.getTime()).pop() ?? g.prices.points[0];
  return `demand ${(g.demand.mw / 1000).toFixed(1)} GW${tag(g.demand.source)}, spot now €${Math.round(nowPrice.eurPerMWh)}/MWh${tag(g.prices.source)}, CO2 ${g.carbon.gPerKWh} g/kWh daily avg${tag(g.carbon.source)}`;
}
