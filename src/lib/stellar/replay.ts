/**
 * Replay of one real peak day on the Spanish grid: REAL grid data (Red Eléctrica), SIMULATED meters. The market
 * runs on the day's morning peak and again on its evening peak.
 */
import type { SpainGrid } from "../data/ree";
import { recorded, REPLAY_LABEL } from "./replay-data";
import { runStellarRound, type StellarRoundDeps } from "./round";

/** The recorded day laid over the current one, limited to the hours [fromHour, toHour) of local time. */
export function replayGrid(now: Date, fromHour: number, toHour: number): { data: SpainGrid; at: Date } {
  const midnight = Math.floor(now.getTime() / 86_400_000) * 86_400_000 - recorded.utcOffsetMin * 60_000;
  const time = (min: number) => new Date(midnight + min * 60_000);
  const inside = (p: { min: number }) => p.min >= fromHour * 60 && p.min < toHour * 60;
  const at = time(fromHour * 60);
  return {
    at,
    data: {
      prices: { points: recorded.prices.filter(inside).map((p) => ({ start: time(p.min), eurPerMWh: p.eurPerMWh })), source: "recorded" },
      // Real demand at the time the round is planned.
      demand: { mw: [...recorded.demand].reverse().find((p) => p.min <= fromHour * 60)!.mw, at, source: "recorded" },
      forecast: { points: recorded.forecast.map((p) => ({ start: time(p.min), mw: p.mw })), source: "recorded" },
      carbon: { gPerKWh: recorded.carbonGPerKWh, source: "recorded" },
    },
  };
}

export async function runStellarReplay(d: Omit<StellarRoundDeps, "grid" | "outdoorC" | "replay">): Promise<void> {
  const say = d.say ?? (() => {});
  const now = d.now ?? new Date();
  say(`Replay of a real Spanish peak day. ${REPLAY_LABEL}. Outdoor temperature assumed ${recorded.outdoorC} °C.`);
  let unlimited = d.unlimited;
  for (const [name, from, to] of [["Morning", 0, 12], ["Evening", 12, 24]] as const) {
    say(`${name} peak`);
    const { id } = await runStellarRound({ ...d, unlimited, now: undefined, replay: true, outdoorC: recorded.outdoorC, grid: replayGrid(now, from, to) });
    if (id !== null) unlimited = true; // the second half of one replay is not held back by the first
  }
}
