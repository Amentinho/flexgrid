import recorded from "../../../data/fixtures/grid-elexon.json";

/**
 * Live state of the GB electricity system from Elexon's public BMRS API (Insights Solution,
 * no key needed). Each feed falls back on its own to a short date-free recording, so a demo
 * never stalls; the snapshot says which parts are live.
 * Source: Elexon BMRS, https://data.elexon.co.uk/bmrs/api/v1
 */

const API = "https://data.elexon.co.uk/bmrs/api/v1";

export type FeedSource = "live" | "recorded";

export interface GridSnapshot {
  frequency: { hz: number; at: Date; source: FeedSource };
  demand: { mw: number; at: Date; source: FeedSource };
  /** National demand forecast, half-hourly, from now on. */
  forecast: { points: { start: Date; mw: number }[]; source: FeedSource };
  /** Latest settled system (imbalance) price, £/MWh. */
  price: { gbpPerMWh: number; at: Date; source: FeedSource };
}

// ---- pure parsers (tested) ----

export function parseFrequency(json: { data?: { measurementTime: string; frequency: number }[] }) {
  const d = json.data ?? [];
  const last = d[d.length - 1];
  if (!last) throw new Error("no frequency data");
  return { hz: last.frequency, at: new Date(last.measurementTime) };
}

export function parseDemandOutturn(json: { startTime: string; demand: number }[]) {
  const sorted = [...json].sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  const last = sorted[sorted.length - 1];
  if (!last) throw new Error("no demand data");
  return { mw: last.demand, at: new Date(last.startTime) };
}

export function parseDemandForecast(json: { data?: { startTime: string; nationalDemand: number; publishTime?: string }[] }) {
  // Keep the most recently published value per half hour.
  const byStart = new Map<string, { start: Date; mw: number; pub: number }>();
  for (const p of json.data ?? []) {
    const pub = p.publishTime ? Date.parse(p.publishTime) : 0;
    const cur = byStart.get(p.startTime);
    if (!cur || pub >= cur.pub) byStart.set(p.startTime, { start: new Date(p.startTime), mw: p.nationalDemand, pub });
  }
  const points = [...byStart.values()].sort((a, b) => a.start.getTime() - b.start.getTime()).map(({ start, mw }) => ({ start, mw }));
  if (!points.length) throw new Error("no demand forecast");
  return points;
}

export function parseSystemPrices(json: { data?: { startTime: string; systemSellPrice: number }[] }) {
  const d = [...(json.data ?? [])].sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  const last = d[d.length - 1];
  if (!last) throw new Error("no system prices");
  return { gbpPerMWh: last.systemSellPrice, at: new Date(last.startTime) };
}

// ---- recorded fallback (offsets relative to now, no dates) ----

export function recordedGrid(now = new Date()): GridSnapshot {
  const at = (min: number) => new Date(now.getTime() + min * 60_000);
  const halfHour = new Date(Math.floor(now.getTime() / 1_800_000) * 1_800_000);
  return {
    frequency: { hz: recorded.frequencyHz, at: at(-1), source: "recorded" },
    demand: { mw: recorded.demandMW, at: at(-10), source: "recorded" },
    forecast: {
      points: recorded.forecast.map((p) => ({ start: new Date(halfHour.getTime() + p.offsetMin * 60_000), mw: p.mw })),
      source: "recorded",
    },
    price: { gbpPerMWh: recorded.systemPriceGBPperMWh, at: at(-120), source: "recorded" },
  };
}

// ---- live fetch ----

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

export async function getGridSnapshot(opts: { now?: Date; fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<GridSnapshot> {
  const now = opts.now ?? new Date();
  const f = opts.fetchImpl ?? fetch;
  const get = async (path: string) => {
    const res = await f(`${API}${path}`, { signal: AbortSignal.timeout(opts.timeoutMs ?? 6000) });
    if (!res.ok) throw new Error(`elexon ${res.status} ${path}`);
    return res.json();
  };
  const fb = recordedGrid(now);
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const [freq, demand, forecast, price] = await Promise.all([
    get(`/system/frequency?from=${iso(new Date(now.getTime() - 10 * 60_000))}&to=${iso(now)}&format=json`)
      .then((j) => ({ ...parseFrequency(j), source: "live" as const }))
      .catch(() => fb.frequency),
    get(`/demand/outturn/summary?format=json`)
      .then((j) => ({ ...parseDemandOutturn(j), source: "live" as const }))
      .catch(() => fb.demand),
    get(`/forecast/demand/day-ahead/latest?from=${iso(now)}&to=${iso(new Date(now.getTime() + 36 * 3_600_000))}&format=json`)
      .then((j) => ({ points: parseDemandForecast(j), source: "live" as const }))
      .catch(() => fb.forecast),
    get(`/balancing/settlement/system-prices/${day(now)}?format=json`)
      .then((j) => parseSystemPrices(j))
      .catch(() => get(`/balancing/settlement/system-prices/${day(new Date(now.getTime() - 86_400_000))}?format=json`).then((j) => parseSystemPrices(j)))
      .then((p) => ({ ...p, source: "live" as const }))
      .catch(() => fb.price),
  ]);
  return { frequency: freq, demand, forecast, price };
}

/** Mean forecast demand over [start, end); null if the forecast doesn't cover it. */
export function forecastMeanMW(points: GridSnapshot["forecast"]["points"], start: Date, end: Date): number | null {
  const inWin = points.filter((p) => p.start >= new Date(start.getTime() - 1_799_999) && p.start < end);
  if (!inWin.length) return null;
  return inWin.reduce((s, p) => s + p.mw, 0) / inWin.length;
}

export function describeGrid(g: GridSnapshot): string {
  const tag = (s: FeedSource) => (s === "live" ? "" : " rec");
  return `${g.frequency.hz.toFixed(2)} Hz${tag(g.frequency.source)}, demand ${(g.demand.mw / 1000).toFixed(1)} GW${tag(g.demand.source)}, imbalance £${Math.round(g.price.gbpPerMWh)}/MWh${tag(g.price.source)}`;
}
