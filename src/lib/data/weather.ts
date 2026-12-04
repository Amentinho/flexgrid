import recorded from "../../../data/fixtures/weather-london.json";
import type { DataSource } from "./carbon";

/**
 * Hourly outdoor temperature from Open-Meteo (no key needed), used by the heat-pump agent:
 * colder hours mean the house loses heat faster, so a shift costs more comfort.
 * Falls back to a recorded forecast, marked "recorded".
 */

export interface HourTemp {
  time: Date;
  tempC: number;
}

export interface WeatherForecast {
  source: DataSource;
  hours: HourTemp[];
}

export const LONDON = { latitude: 51.51, longitude: -0.13 };

interface ApiResponse {
  hourly?: { time: string[]; temperature_2m: (number | null)[] };
}

/** Open-Meteo returns "YYYY-MM-DDTHH:MM" local to the requested timezone; we request UTC. */
export function parseOpenMeteo(json: ApiResponse): HourTemp[] {
  const h = json.hourly;
  if (!h) return [];
  const out: HourTemp[] = [];
  h.time.forEach((t, i) => {
    const v = h.temperature_2m[i];
    if (typeof v === "number") out.push({ time: new Date(t + ":00Z"), tempC: v });
  });
  return out;
}

export function recordedWeather(now = new Date()): HourTemp[] {
  const start = new Date(now);
  start.setUTCMinutes(0, 0, 0);
  return recorded.hours.map((h) => ({ time: new Date(start.getTime() + h.offsetH * 3_600_000), tempC: h.tempC }));
}

export async function getWeather(
  opts: { now?: Date; fetchImpl?: typeof fetch; timeoutMs?: number; latitude?: number; longitude?: number } = {},
): Promise<WeatherForecast> {
  const now = opts.now ?? new Date();
  const f = opts.fetchImpl ?? fetch;
  const lat = opts.latitude ?? LONDON.latitude;
  const lon = opts.longitude ?? LONDON.longitude;
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=temperature_2m&forecast_days=2&timezone=UTC`;
    const res = await f(url, { signal: AbortSignal.timeout(opts.timeoutMs ?? 6000) });
    if (!res.ok) throw new Error(`open-meteo ${res.status}`);
    const hours = parseOpenMeteo((await res.json()) as ApiResponse);
    if (hours.length < 12) throw new Error("open-meteo returned too few hours");
    return { source: "live", hours };
  } catch {
    return { source: "recorded", hours: recordedWeather(now) };
  }
}

/** Mean temperature over [start, end), nearest hours if the window falls between samples. */
export function meanTemp(hours: HourTemp[], start: Date, end: Date): number {
  const inWin = hours.filter((h) => h.time >= new Date(start.getTime() - 3_599_999) && h.time < end);
  const pool = inWin.length ? inWin : hours;
  return Math.round((pool.reduce((s, h) => s + h.tempC, 0) / pool.length) * 10) / 10;
}
