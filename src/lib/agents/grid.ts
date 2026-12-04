import { dirtiestWindow, type CarbonForecast, type Window } from "../data/carbon";
import { toUnits } from "../hedera/escrow";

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

export function planNeed(forecast: CarbonForecast, now = new Date(), limits = DEFAULT_GRID_LIMITS): NeedPlan | null {
  const w = dirtiestWindow(forecast.periods, limits.hours, limits.lookaheadHours, now);
  if (!w) return null;
  const bandKW = BAND_KW[w.peakIndex];
  if (!bandKW) return null; // low or very low carbon: nothing to buy
  const pricePerKWh = priceForIntensity(w.avgGPerKWh);
  const { kW, capFlex } = clampNeed(bandKW, bandKW * limits.hours * pricePerKWh, limits);
  const source = forecast.source === "live" ? "live" : "recorded";
  return {
    window: w,
    kW,
    capUnits: toUnits(capFlex.toFixed(2)),
    pricePerKWh,
    signal: `carbon ${w.avgGPerKWh} g/kWh ${w.peakIndex} (${source})`,
    why: `Dirtiest ${limits.hours} h in the next ${limits.lookaheadHours} h averages ${w.avgGPerKWh} gCO2/kWh (${w.peakIndex}). Buying ${kW} kW of reduction at up to ${pricePerKWh} FLEX/kWh.`,
  };
}
