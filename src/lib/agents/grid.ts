import { dirtiestWindow, type CarbonForecast, type Window } from "../data/carbon";
import { toUnits } from "../hedera/escrow";
import { describeGrid, forecastMeanMW, type GridSnapshot } from "../data/elexon";
import { describeSpain, type SpainGrid } from "../data/ree";

/**
 * Grid agent planning: find the dirtiest upcoming window and decide how much
 * reduction to buy there and the most it will pay. Deterministic and bounded;
 * the LLM layer may only adjust within GridLimits, and the guardrail re-clamps.
 */

export interface GridLimits {
  minKW: number;
  maxKW: number;
  maxCapFlex: number; // budget ceiling per round
  hours: number; // window length
  lookaheadHours: number;
}

export const DEFAULT_GRID_LIMITS: GridLimits = { minKW: 5, maxKW: 30, maxCapFlex: 60, hours: 1, lookaheadHours: 24 };

/** How much each band is worth buying. Low-carbon hours don't need flexibility at all. */
const BAND_KW: Record<string, number> = { "very high": 25, high: 20, moderate: 12 };

export interface NeedPlan {
  window: Window;
  kW: number;
  capUnits: bigint;
  pricePerKWh: number; // FLEX the grid is willing to pay per kWh shifted, at most
  signal: string; // short description of the data that drove it
  why: string;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Willingness to pay rises with carbon intensity: 1.00 FLEX/kWh at 150 g, +0.5 per 100 g, capped. */
export function priceForIntensity(g: number): number {
  return r2(Math.min(2.5, Math.max(0.6, 1 + (g - 150) * 0.005)));
}

export function clampNeed(kW: number, capFlex: number, limits: GridLimits): { kW: number; capFlex: number } {
  return {
    kW: Math.round(Math.min(limits.maxKW, Math.max(limits.minKW, kW)) * 10) / 10,
    capFlex: r2(Math.min(limits.maxCapFlex, Math.max(0.01, capFlex))),
  };
}

/** How the live grid state scales the carbon-based need. All factors are bounded. */
export interface GridFactors {
  demand: number; // window demand vs the next-24h average
  price: number; // system imbalance price stress
  frequency: number; // live frequency deviation, only for windows starting soon
  notes: string[];
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function gridFactors(g: GridSnapshot, start: Date, end: Date, now: Date): GridFactors {
  const notes: string[] = [];
  const horizon = g.forecast.points.filter((p) => p.start >= now && p.start.getTime() < now.getTime() + 24 * 3_600_000);
  const avg = horizon.length ? horizon.reduce((s, p) => s + p.mw, 0) / horizon.length : null;
  const inWin = forecastMeanMW(g.forecast.points, start, end);
  let demand = 1;
  if (avg && inWin) {
    demand = r2(clamp(inWin / avg, 0.85, 1.2));
    notes.push(`window demand ${(inWin / 1000).toFixed(1)} GW vs ${(avg / 1000).toFixed(1)} GW average`);
  }
  // GB imbalance prices sit around £50–150/MWh; scarcity pushes them far higher.
  const price = r2(clamp(1 + (g.price.gbpPerMWh - 100) / 500, 0.9, 1.3));
  notes.push(`imbalance price £${Math.round(g.price.gbpPerMWh)}/MWh`);
  let frequency = 1;
  const soon = start.getTime() - now.getTime() <= 2 * 3_600_000;
  if (soon && g.frequency.hz < 49.9) {
    frequency = 1.1; // generation is short right now
    notes.push(`frequency low at ${g.frequency.hz.toFixed(2)} Hz`);
  }
  return { demand, price, frequency, notes };
}

export function planNeed(forecast: CarbonForecast, now = new Date(), limits = DEFAULT_GRID_LIMITS, grid?: GridSnapshot): NeedPlan | null {
  const w = dirtiestWindow(forecast.periods, limits.hours, limits.lookaheadHours, now);
  if (!w) return null;
  const bandKW = BAND_KW[w.peakIndex];
  if (!bandKW) return null; // low or very low carbon: nothing to buy
  const f = grid ? gridFactors(grid, w.start, w.end, now) : { demand: 1, price: 1, frequency: 1, notes: [] };
  const pricePerKWh = r2(Math.min(2.5, priceForIntensity(w.avgGPerKWh) * f.price));
  const { kW, capFlex } = clampNeed(bandKW * f.demand * f.frequency, bandKW * f.demand * f.frequency * limits.hours * pricePerKWh, limits);
  const source = forecast.source === "live" ? "live" : "recorded";
  const gridText = grid ? `; ${describeGrid(grid)}` : "";
  return {
    window: w,
    kW,
    capUnits: toUnits(capFlex.toFixed(2)),
    pricePerKWh,
    signal: `carbon ${w.avgGPerKWh} g/kWh ${w.peakIndex} (${source})${gridText}`,
    why:
      `Dirtiest ${limits.hours} h in the next ${limits.lookaheadHours} h averages ${w.avgGPerKWh} gCO2/kWh (${w.peakIndex}).` +
      (f.notes.length ? ` Grid: ${f.notes.join("; ")}.` : "") +
      ` Buying ${kW} kW of reduction at up to ${pricePerKWh} FLEX/kWh.`,
  };
}

// ---------------------------------------------------------------------------
// Spain (default region): plan from the REE day-ahead spot price and demand.
// FLEX is a test token valued notionally at €1 (no real value), so prices are €/kWh.
// ---------------------------------------------------------------------------

export const SPAIN_GRID_LIMITS: GridLimits = { minKW: 5, maxKW: 30, maxCapFlex: 10, hours: 1, lookaheadHours: 24 };

/** Carbon value used to price avoided emissions, €/tCO2 (roughly the EU ETS level). */
export const CARBON_EUR_PER_TONNE = 80;

/** Need size by how far the peak hour's price sits above the day's average. */
export function bandForRatio(ratio: number): { band: string; kW: number } | null {
  if (ratio >= 1.5) return { band: "very high", kW: 25 };
  if (ratio >= 1.25) return { band: "high", kW: 20 };
  if (ratio >= 1.1) return { band: "moderate", kW: 12 };
  return null;
}

/**
 * Willingness to pay per kWh shifted out of the peak: the price spread it avoids
 * (peak minus average, €/MWh -> €/kWh) plus the value of the CO2 not emitted.
 */
export function spainPricePerKWh(peakEurMWh: number, avgEurMWh: number, gPerKWh: number): number {
  const spread = Math.max(0, peakEurMWh - avgEurMWh) / 1000;
  const carbon = (gPerKWh * CARBON_EUR_PER_TONNE) / 1_000_000;
  return r2(Math.min(0.4, Math.max(0.02, spread + carbon)));
}

/** Most expensive window of `hours` that starts between now and the lookahead. */
export function priciestWindow(points: SpainGrid["prices"]["points"], hours: number, lookaheadHours: number, now: Date) {
  const step = points.length > 1 ? points[1].start.getTime() - points[0].start.getTime() : 900_000;
  const n = Math.max(1, Math.round((hours * 3_600_000) / step));
  const horizon = now.getTime() + lookaheadHours * 3_600_000;
  const ahead = points.filter((p) => p.start.getTime() >= now.getTime() && p.start.getTime() < horizon);
  if (ahead.length < n) return null;
  let best: { i: number; avg: number } | null = null;
  for (let i = 0; i + n <= ahead.length; i++) {
    const avg = ahead.slice(i, i + n).reduce((s, p) => s + p.eurPerMWh, 0) / n;
    if (!best || avg > best.avg) best = { i, avg };
  }
  const avgAll = ahead.reduce((s, p) => s + p.eurPerMWh, 0) / ahead.length;
  const start = ahead[best!.i].start;
  return { start, end: new Date(start.getTime() + n * step), peak: best!.avg, avg: avgAll };
}

export function planNeedSpain(g: SpainGrid, now = new Date(), limits = SPAIN_GRID_LIMITS): NeedPlan | null {
  const w = priciestWindow(g.prices.points, limits.hours, limits.lookaheadHours, now);
  if (!w) return null;
  const ratio = w.peak / w.avg;
  const b = bandForRatio(ratio);
  if (!b) return null; // flat prices: nothing worth shifting
  // Demand factor: window demand vs the forecast average (forecast only covers about a day).
  const inWin = g.forecast.points.filter((p) => p.start >= w.start && p.start < w.end);
  const avgFc = g.forecast.points.length ? g.forecast.points.reduce((s, p) => s + p.mw, 0) / g.forecast.points.length : 0;
  const demand = inWin.length && avgFc ? r2(clamp(inWin.reduce((s, p) => s + p.mw, 0) / inWin.length / avgFc, 0.85, 1.2)) : 1;
  const pricePerKWh = spainPricePerKWh(w.peak, w.avg, g.carbon.gPerKWh);
  const { kW, capFlex } = clampNeed(b.kW * demand, b.kW * demand * limits.hours * pricePerKWh, limits);
  const src = (s: string) => (s === "live" ? "live" : "recorded");
  return {
    window: { start: w.start, end: w.end, avgGPerKWh: g.carbon.gPerKWh, peakIndex: b.band },
    kW,
    capUnits: toUnits(capFlex.toFixed(2)),
    pricePerKWh,
    signal: `ES spot €${Math.round(w.peak)}/MWh vs €${Math.round(w.avg)} avg, ${b.band} (${src(g.prices.source)}); ${describeSpain(g)}`,
    why:
      `Priciest ${limits.hours} h in the next ${limits.lookaheadHours} h averages €${Math.round(w.peak)}/MWh, ${ratio.toFixed(2)}x the €${Math.round(w.avg)}/MWh average.` +
      (demand !== 1 ? ` Window demand is ${demand}x the forecast average.` : "") +
      ` Paying up to €${pricePerKWh}/kWh (spread plus ${g.carbon.gPerKWh} gCO2/kWh at €${CARBON_EUR_PER_TONNE}/t) for ${kW} kW.`,
  };
}
