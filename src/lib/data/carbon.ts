import recorded from "../../../data/fixtures/carbon-fw48h.json";

/**
 * Grid carbon intensity forecast for Great Britain from the public UK Carbon Intensity API
 * (api.carbonintensity.org.uk, no key needed). Half-hourly, 48 hours ahead.
 * If the API is unreachable, a recorded forecast is used instead and marked "recorded".
 */

export type DataSource = "live" | "recorded";

export interface CarbonPeriod {
  from: Date;
  to: Date;
  gPerKWh: number; // forecast intensity, gCO2/kWh
  index: string; // "very low" | "low" | "moderate" | "high" | "very high"
}

export interface CarbonForecast {
  source: DataSource;
  periods: CarbonPeriod[];
}

const API = "https://api.carbonintensity.org.uk";

interface ApiResponse {
  data: { from: string; to: string; intensity: { forecast: number; actual: number | null; index: string } }[];
}

/** API timestamps look like "2026-01-01T17:00Z" (no seconds), which Date parses fine. */
export function parseCarbonApi(json: ApiResponse): CarbonPeriod[] {
  return (json.data ?? [])
    .filter((p) => typeof p.intensity?.forecast === "number")
    .map((p) => ({
      from: new Date(p.from),
      to: new Date(p.to),
      gPerKWh: p.intensity.forecast,
      index: p.intensity.index,
    }));
}

/** The recorded forecast, rebased so its first period starts at the half hour containing `now`. */
export function recordedCarbon(now = new Date()): CarbonPeriod[] {
  const start = new Date(now);
  start.setUTCSeconds(0, 0);
  start.setUTCMinutes(start.getUTCMinutes() < 30 ? 0 : 30);
  const step = recorded.periodMinutes * 60_000;
  return recorded.periods.map((p) => ({
    from: new Date(start.getTime() + p.offsetMin * 60_000),
    to: new Date(start.getTime() + p.offsetMin * 60_000 + step),
    gPerKWh: p.forecast,
    index: p.index,
  }));
}

const apiTime = (d: Date) => d.toISOString().slice(0, 16) + "Z";

export async function getCarbonForecast(opts: { now?: Date; fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<CarbonForecast> {
  const now = opts.now ?? new Date();
  const f = opts.fetchImpl ?? fetch;
  try {
    const res = await f(`${API}/intensity/${apiTime(now)}/fw48h`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 6000),
    });
    if (!res.ok) throw new Error(`carbon API ${res.status}`);
    const periods = parseCarbonApi((await res.json()) as ApiResponse);
    if (periods.length < 4) throw new Error("carbon API returned too few periods");
    return { source: "live", periods };
  } catch {
    return { source: "recorded", periods: recordedCarbon(now) };
  }
}

export interface Window {
  start: Date;
  end: Date;
  avgGPerKWh: number;
  peakIndex: string;
}

/**
 * The dirtiest contiguous window of `hours` length that starts between now and `lookaheadHours` ahead.
 * This is where shifting load away saves the most CO2, so the grid agent asks for flexibility there.
 */
export function dirtiestWindow(periods: CarbonPeriod[], hours: number, lookaheadHours = 24, now = new Date()): Window | null {
  const n = Math.round(hours * 2); // half-hour periods per window
  const horizon = now.getTime() + lookaheadHours * 3_600_000;
  let best: Window | null = null;
  for (let i = 0; i + n <= periods.length; i++) {
    const first = periods[i];
    // A window must not have started yet (load can't be shifted retroactively) and must start within the lookahead.
    if (first.from.getTime() < now.getTime() || first.from.getTime() > horizon) continue;
    const slice = periods.slice(i, i + n);
    const avg = slice.reduce((s, p) => s + p.gPerKWh, 0) / n;
    if (!best || avg > best.avgGPerKWh) {
      const peak = slice.reduce((a, b) => (b.gPerKWh > a.gPerKWh ? b : a));
      best = { start: first.from, end: slice[n - 1].to, avgGPerKWh: Math.round(avg), peakIndex: peak.index };
    }
  }
  return best;
}
