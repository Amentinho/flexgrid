import { rngFor, uniform } from "./prng";

/**
 * SIMULATED smart meter. There is no real hardware: readings come from a seeded,
 * deterministic model so every round can be replayed and audited. Everything this
 * module produces must be labelled "simulated" wherever it is shown.
 */
export const METER_SOURCE = "simulated-meter" as const;

export interface SimProfile {
  /** Expected consumption in the window if the device does NOT shift (kW). */
  baselineKW: number;
  /** Chance that a committed shift under-delivers (equipment, owner override, etc.). */
  pFail: number;
  /** Delivered share of the commitment when it under-delivers, as [min, max). */
  failShare: [number, number];
  /** Delivered share of the commitment on a normal day, as [min, max). */
  okShare: [number, number];
  /** Relative noise on the baseline reading, e.g. 0.03 = ±3%. */
  baselineNoise: number;
}

/**
 * Per-device simulation profiles. The workshop is deliberately the least reliable:
 * its owner's machines often can't wait, which is what makes it the agent at risk of pruning.
 */
export const SIM_PROFILES: Record<string, SimProfile> = {
  ev: { baselineKW: 11, pFail: 0.03, failShare: [0.3, 0.7], okShare: [0.97, 1.03], baselineNoise: 0.02 },
  heatpump: { baselineKW: 5, pFail: 0.07, failShare: [0.4, 0.8], okShare: [0.93, 1.05], baselineNoise: 0.04 },
  boiler: { baselineKW: 3, pFail: 0.02, failShare: [0.3, 0.7], okShare: [0.96, 1.02], baselineNoise: 0.02 },
  workshop: { baselineKW: 14, pFail: 0.45, failShare: [0.2, 0.6], okShare: [0.92, 1.0], baselineNoise: 0.05 },
};

export interface MeterReading {
  source: typeof METER_SOURCE;
  agent: string;
  round: string;
  /** Energy the device would have used in the window without shifting (kWh). */
  beforeKWh: number;
  /** Energy actually metered in the window (kWh). */
  afterKWh: number;
  /** What happened during the window, in plain words (device simulator only). */
  cause?: string;
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;

/**
 * Produce the before/after readings for one awarded commitment.
 * Deterministic in (seed, round, agent). The reduction can never exceed the baseline.
 */
export function simulateDelivery(args: {
  seed: string | number;
  round: string;
  agent: string; // device label, e.g. "ev"
  committedKW: number;
  hours: number;
  profile?: SimProfile;
}): MeterReading {
  const profile = args.profile ?? SIM_PROFILES[args.agent];
  if (!profile) throw new Error(`no simulation profile for ${args.agent}`);
  if (args.committedKW < 0 || args.hours <= 0) throw new Error("invalid commitment");

  const rng = rngFor(args.seed, args.round, args.agent);
  const noise = uniform(rng, -profile.baselineNoise, profile.baselineNoise);
  const beforeKWh = profile.baselineKW * args.hours * (1 + noise);

  const fails = rng() < profile.pFail;
  const share = fails ? uniform(rng, ...profile.failShare) : uniform(rng, ...profile.okShare);
  const reduction = Math.min(beforeKWh, args.committedKW * args.hours * share);

  return {
    source: METER_SOURCE,
    agent: args.agent,
    round: args.round,
    beforeKWh: round3(beforeKWh),
    afterKWh: round3(beforeKWh - reduction),
  };
}
