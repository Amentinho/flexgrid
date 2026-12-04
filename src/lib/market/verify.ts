import type { MeterReading } from "../sim/meter";

/** A delivery counts as verified if at least 90% of the committed energy was shed. */
export const DELIVERY_THRESHOLD = 0.9;

/** Prune rule: 2 failures within the agent's last 3 awarded rounds retires its ENS subname. */
export const PRUNE_WINDOW = 3;
export const PRUNE_FAILURES = 2;

export interface Verification {
  committedKWh: number;
  deliveredKWh: number;
  /** delivered / committed */
  ratio: number;
  ok: boolean;
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

export function verifyDelivery(
  committedKW: number,
  hours: number,
  reading: Pick<MeterReading, "beforeKWh" | "afterKWh">,
  threshold = DELIVERY_THRESHOLD,
): Verification {
  if (!(committedKW > 0) || !(hours > 0)) throw new Error("commitment must be positive");
  const committedKWh = committedKW * hours;
  // A meter that shows more use than the baseline delivered nothing, not a negative amount.
  const deliveredKWh = Math.max(0, reading.beforeKWh - reading.afterKWh);
  const ratio = deliveredKWh / committedKWh;
  return {
    committedKWh: r3(committedKWh),
    deliveredKWh: r3(deliveredKWh),
    ratio: r3(ratio),
    ok: ratio + 1e-9 >= threshold,
  };
}

/** Outcome history of one agent, oldest first: true = verified, false = failed. */
export type History = boolean[];

export interface Standing {
  failuresInWindow: number;
  totalFailures: number;
  prune: boolean;
}

export function standing(history: History, window = PRUNE_WINDOW, maxFailures = PRUNE_FAILURES): Standing {
  const recent = history.slice(-window);
  const failuresInWindow = recent.filter((ok) => !ok).length;
  return {
    failuresInWindow,
    totalFailures: history.filter((ok) => !ok).length,
    prune: failuresInWindow >= maxFailures,
  };
}
