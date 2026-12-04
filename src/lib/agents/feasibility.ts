import type { Device, Mandate } from "./fleet";

/**
 * Deterministic feasibility: how many kW can this device shed during the window
 * WITHOUT breaking its owner's mandate, and what does that cost it privately?
 * This is a hard limit. The LLM decides whether and how much to bid within it, never above.
 */

export interface WindowSpec {
  start: Date;
  end: Date;
  outdoorC: number; // mean outdoor temperature over the window
}

export interface Feasibility {
  maxKW: number;
  /** Private cost floor per kWh at maxKW, incl. urgency premium. Never bid below this. */
  costFloorPerKWh: number;
  /** Plain-language reasons, shown to the LLM and in the UI. */
  reasons: string[];
}

const hoursBetween = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 3_600_000;
const r2 = (x: number) => Math.round(x * 100) / 100;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** Next occurrence of an hour (UTC) strictly after `t`. */
export function nextHourUTC(t: Date, hour: number): Date {
  const d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), hour));
  if (d.getTime() <= t.getTime()) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

function ev(m: Extract<Mandate, { kind: "ev" }>, w: WindowSpec, now: Date) {
  const h = hoursBetween(w.start, w.end);
  const deadline = nextHourUTC(now, m.deadlineHourUTC);
  const needKWh = Math.max(0, m.targetKWh - m.socKWh);
  const reasons = [`needs ${r2(needKWh)} kWh by ${String(m.deadlineHourUTC).padStart(2, "0")}:00 UTC`];
  if (w.end > deadline) return { maxKW: 0, slack: 0, reasons: [...reasons, "window ends after the deadline"] };
  // Charging hours available before the deadline outside the window.
  const outsideH = Math.max(0, hoursBetween(now, deadline) - h);
  const outsideKWh = outsideH * m.chargerKW;
  // Shedding x kW in the window leaves (chargerKW - x) * h charged during it.
  const maxKW = clamp(m.chargerKW - (needKWh - outsideKWh) / h, 0, m.chargerKW);
  const slack = needKWh > 0 ? outsideKWh / needKWh : 99; // >1 means time to spare
  reasons.push(`${r2(outsideH)} h of charging left outside the window (slack ${r2(slack)}x)`);
  return { maxKW, slack, reasons };
}

function heatpump(m: Extract<Mandate, { kind: "heatpump" }>, w: WindowSpec) {
  const h = hoursBetween(w.start, w.end);
  const gap = Math.max(0.1, m.indoorC - w.outdoorC);
  // With the heat pump fully off the room loses loss*gap °C per hour; shedding a fraction f loses f of that.
  const dropIfOff = m.lossPerHourPerDeltaC * gap * h;
  const headroom = m.indoorC - m.minC;
  const f = clamp(headroom / dropIfOff, 0, 1);
  const reasons = [
    `indoor ${m.indoorC} °C, floor ${m.minC} °C, outdoor ${w.outdoorC} °C`,
    `fully off for ${r2(h)} h would drop ${r2(dropIfOff)} °C`,
  ];
  // Comfort premium grows as the drop approaches the floor.
  return { maxKW: f * m.ratedKW, slack: headroom / dropIfOff, reasons };
}

function boiler(m: Extract<Mandate, { kind: "boiler" }>, w: WindowSpec) {
  const h = hoursBetween(w.start, w.end);
  const after = m.tankC - m.lossCPerHour * h;
  const ok = after >= m.minC;
  return {
    maxKW: ok ? m.ratedKW : 0,
    slack: (m.tankC - m.minC) / Math.max(0.01, m.lossCPerHour * h),
    reasons: [`tank ${m.tankC} °C would fall to ${r2(after)} °C (floor ${m.minC} °C)`],
  };
}

function workshop(m: Extract<Mandate, { kind: "workshop" }>, w: WindowSpec) {
  const s = w.start.getUTCHours() + w.start.getUTCMinutes() / 60;
  const e = s + hoursBetween(w.start, w.end);
  const clash = m.bookedJobsUTC.find(([a, b]) => s < b && e > a);
  if (clash) return { maxKW: 0, slack: 0, reasons: [`booked job ${clash[0]}:00–${clash[1]}:00 UTC overlaps the window`] };
  return { maxKW: m.discretionaryKW, slack: 3, reasons: ["no booked job in the window; discretionary machining can wait"] };
}

/** Urgency premium: little slack makes shifting costlier, up to +150%. */
export function urgencyMultiplier(slack: number): number {
  if (slack >= 3) return 1;
  if (slack <= 1) return 2.5;
  return r2(1 + 1.5 * ((3 - slack) / 2));
}

export function assessFeasibility(d: Device, w: WindowSpec, now = new Date()): Feasibility {
  if (!(w.end > w.start)) throw new Error("window must have positive length");
  const m = d.mandate;
  const res =
    m.kind === "ev" ? ev(m, w, now) : m.kind === "heatpump" ? heatpump(m, w) : m.kind === "boiler" ? boiler(m, w) : workshop(m, w);
  const maxKW = Math.floor(res.maxKW * 10) / 10; // round down: never promise more than is safe
  const mult = urgencyMultiplier(res.slack);
  return {
    maxKW,
    costFloorPerKWh: r2(d.economics.baseCostPerKWh * mult),
    reasons: maxKW > 0 ? [...res.reasons, `can shed up to ${maxKW} kW`] : [...res.reasons, "cannot shed anything without breaking the mandate"],
  };
}
