import type { Device } from "../agents/fleet";
import { nextHourUTC, type WindowSpec } from "../agents/feasibility";
import { METER_SOURCE, SIM_PROFILES, type MeterReading } from "./meter";
import { rngFor, uniform } from "./prng";

/**
 * SIMULATED delivery, minute by minute. There is no real hardware: each device is
 * a small physical/behavioural model driven by the real outdoor temperature and the time
 * of day, and seeded so every round can be replayed exactly.
 *
 *  - EV: the charger pauses; the owner may need the car early (likelier when charging is tight).
 *  - Heat pump: the room cools toward the outdoor temperature; the thermostat or an occupant
 *    takes over if it gets too cold.
 *  - Water heater: the tank cools; a shower (likelier morning/evening) can force a reheat.
 *  - Workshop: a rush job can arrive and the machines must run.
 *
 * Shedding stops at the first override; delivered energy is the shed held until then.
 */

export interface DeviceDelivery extends MeterReading {
  cause: string;
  shedMinutes: number;
  windowMinutes: number;
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;
const hhmm = (d: Date) => d.toISOString().slice(11, 16);

/** Chance of a hot-water draw in a given UTC hour (showers, washing up). */
export function drawChancePerHour(hourUTC: number): number {
  if (hourUTC >= 6 && hourUTC < 9) return 0.35;
  if (hourUTC >= 17 && hourUTC < 22) return 0.3;
  return 0.08;
}

/**
 * Owner events a dashboard visitor can trigger for a round (still SIMULATED: they stand in for what a real
 * owner might do). Each one ends the shed early, at a point drawn from its own random stream, so a round
 * without visitor events replays exactly as before.
 */
export const OWNER_EVENTS: Record<string, { button: string; cause: (hhmm: string) => string }> = {
  ev: { button: "EV owner takes the car early", cause: (t) => `owner took the car early (visitor event) and charging resumed at ${t}` },
  heatpump: { button: "Someone turns the heating up", cause: (t) => `an occupant turned the heating up (visitor event) at ${t}` },
  boiler: { button: "Long hot shower", cause: (t) => `a long shower (visitor event) at ${t} emptied the tank, heater had to reheat` },
  workshop: { button: "Rush job at the workshop", cause: (t) => `a rush job arrived (visitor event) at ${t}, machines restarted` },
};

/** Workshop rush jobs: chance one arrives in any hour of a shed. */
export const WORKSHOP_RUSH_PER_HOUR = 0.45;

export function simulateDeviceDelivery(args: {
  seed: string | number;
  round: string;
  device: Device;
  window: WindowSpec;
  committedKW: number;
  now: Date;
  /** A visitor triggered this device's owner event for the round. */
  ownerEvent?: boolean;
}): DeviceDelivery {
  const { device: d, window: w, committedKW } = args;
  const minutes = Math.round((w.end.getTime() - w.start.getTime()) / 60_000);
  if (minutes <= 0 || committedKW < 0) throw new Error("invalid commitment");
  const rng = rngFor(args.seed, args.round, `${d.label}/device-v1`);
  const profile = SIM_PROFILES[d.label];
  const baselineKW = profile?.baselineKW ?? committedKW;
  const noise = uniform(rng, -(profile?.baselineNoise ?? 0.03), profile?.baselineNoise ?? 0.03);
  const at = (m: number) => new Date(w.start.getTime() + m * 60_000);

  let stop = minutes; // minute the shed ends
  let cause = "";
  const m = d.mandate;

  if (m.kind === "ev") {
    // Tighter charging (less slack before the deadline) makes an early departure override likelier.
    const deadline = nextHourUTC(args.now, m.deadlineHourUTC);
    const needKWh = Math.max(0, m.targetKWh - m.socKWh);
    const outsideKWh = Math.max(0, (deadline.getTime() - args.now.getTime()) / 3_600_000 - minutes / 60) * m.chargerKW;
    const slack = needKWh > 0 ? outsideKWh / needKWh : 9;
    const pOverride = 0.02 + 0.1 * Math.max(0, 1 - slack / 2);
    if (rng() < pOverride) {
      stop = Math.floor(uniform(rng, 0.2, 0.9) * minutes);
      cause = `owner needed the car early and resumed charging at ${hhmm(at(stop))}`;
    } else cause = "charger paused for the whole window";
  } else if (m.kind === "heatpump") {
    const f = Math.min(1, committedKW / m.ratedKW);
    let tin = m.indoorC;
    for (let i = 0; i < minutes; i++) {
      tin -= (m.lossPerHourPerDeltaC * (tin - w.outdoorC) * f) / 60;
      if (tin <= m.minC + 0.2) {
        stop = i;
        cause = `room fell to ${tin.toFixed(1)} °C (outdoor ${w.outdoorC} °C), thermostat resumed heating at ${hhmm(at(i))}`;
        break;
      }
      // Occupants are likelier to turn the heat back up as the room nears the floor.
      if (rng() < 0.0004 + 0.003 * Math.max(0, m.minC + 1.2 - tin)) {
        stop = i;
        cause = `occupant turned the heating up at ${tin.toFixed(1)} °C, ${hhmm(at(i))}`;
        break;
      }
    }
    if (!cause) cause = `room drifted from ${m.indoorC} to ${tin.toFixed(1)} °C (outdoor ${w.outdoorC} °C), within comfort`;
  } else if (m.kind === "boiler") {
    let tank = m.tankC;
    for (let i = 0; i < minutes; i++) {
      tank -= m.lossCPerHour / 60;
      if (rng() < drawChancePerHour(at(i).getUTCHours()) / 60) {
        const drop = uniform(rng, 6, 14);
        tank -= drop;
        if (tank < m.minC) {
          stop = i;
          cause = `a shower at ${hhmm(at(i))} dropped the tank to ${tank.toFixed(1)} °C, heater had to reheat`;
          break;
        }
      }
    }
    if (!cause) cause = `tank ended at ${tank.toFixed(1)} °C, above the ${m.minC} °C floor`;
  } else {
    const pPerMin = 1 - Math.pow(1 - WORKSHOP_RUSH_PER_HOUR, 1 / 60);
    for (let i = 0; i < minutes; i++) {
      if (rng() < pPerMin) {
        stop = i;
        cause = `rush job arrived at ${hhmm(at(i))}, machines restarted`;
        break;
      }
    }
    if (!cause) cause = "discretionary machining waited for the whole window";
  }

  const ev = args.ownerEvent ? OWNER_EVENTS[d.label] : undefined;
  if (ev) {
    const vr = rngFor(args.seed, args.round, `${d.label}/visitor-v1`);
    const when = Math.floor(uniform(vr, 0.15, 0.6) * minutes);
    if (when < stop) {
      stop = when;
      cause = ev.cause(hhmm(at(when)));
    }
  }

  const hours = minutes / 60;
  const beforeKWh = baselineKW * hours * (1 + noise);
  const efficiency = uniform(rng, 0.97, 1.02); // metering and ramp effects
  const reduction = Math.min(beforeKWh, committedKW * (stop / 60) * efficiency);
  return {
    source: METER_SOURCE,
    agent: d.label,
    round: args.round,
    beforeKWh: round3(beforeKWh),
    afterKWh: round3(beforeKWh - reduction),
    cause,
    shedMinutes: stop,
    windowMinutes: minutes,
  };
}
