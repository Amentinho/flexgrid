import { dirtiestWindow, type CarbonForecast, type Window } from "../data/carbon";
import { toUnits } from "../hedera/escrow";
import { describeGrid, forecastMeanMW, type GridSnapshot } from "../data/elexon";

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
