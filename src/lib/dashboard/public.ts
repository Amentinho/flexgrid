import { readTopicEvents, type LoggedEvent } from "../hcs/mirror";
import { mirrorBaseUrl, type MarketConfig } from "../hedera/config";
import type { FlexEvent } from "../hcs/events";

/**
 * Limits for the open demo (PUBLIC_DEMO=on). Every write spends testnet funds, so visitors share a budget.
 * The limits are read from the public HCS log, not from server memory: the app has no database and runs
 * as several serverless instances, and the log is the one place they all agree on.
 */
export interface PublicLimits {
  /** Minimum seconds between two rounds (a round takes 1–2 minutes). */
  roundCooldownS: number;
  /** Rounds per rolling 24 hours. */
  roundsPerDay: number;
  /** Minimum seconds between two guard tests (each leaves a reverted Sepolia tx). */
  guardCooldownS: number;
}

export function publicLimits(env: NodeJS.ProcessEnv = process.env): PublicLimits {
  const n = (k: string, d: number) => {
    const v = Number(env[k]);
    return Number.isFinite(v) && v >= 0 ? v : d;
  };
  return { roundCooldownS: n("PUBLIC_ROUND_COOLDOWN_S", 180), roundsPerDay: n("PUBLIC_ROUNDS_PER_DAY", 60), guardCooldownS: n("PUBLIC_GUARD_COOLDOWN_S", 120) };
}

export const consensusMs = (ts: string) => Math.round(Number(ts) * 1000);

type Gate = { ok: true } | { ok: false; error: string; retryAfterS: number };

const wait = (s: number) => (s >= 90 ? `${Math.ceil(s / 60)} min` : `${Math.ceil(s)} s`);

/** Pure rule: may a visitor start a round now, given when earlier rounds started (ms)? */
export function roundGate(starts: number[], nowMs: number, l: PublicLimits): Gate {
  const last = Math.max(0, ...starts);
  const since = (nowMs - last) / 1000;
  if (since < l.roundCooldownS) {
    const s = l.roundCooldownS - since;
    return { ok: false, error: `A round ran moments ago. Next round possible in ${wait(s)} (open demo: one round every ${wait(l.roundCooldownS)}).`, retryAfterS: Math.ceil(s) };
  }
  const day = starts.filter((t) => nowMs - t < 86_400_000).sort((a, b) => a - b);
  if (day.length >= l.roundsPerDay) {
    const s = (day[day.length - l.roundsPerDay] + 86_400_000 - nowMs) / 1000;
    return { ok: false, error: `The open demo's daily budget of ${l.roundsPerDay} rounds is used up. Next round possible in ${wait(s)}.`, retryAfterS: Math.ceil(s) };
  }
  return { ok: true };
}

/** Pure rule: may a visitor run a guard test now, given when earlier ones were logged (ms)? */
export function guardGate(times: number[], nowMs: number, l: PublicLimits): Gate {
  const since = (nowMs - Math.max(0, ...times)) / 1000;
  if (since < l.guardCooldownS) return { ok: false, error: `A guard test ran moments ago. Try again in ${wait(l.guardCooldownS - since)}.`, retryAfterS: Math.ceil(l.guardCooldownS - since) };
  return { ok: true };
}

const timesOf = (log: LoggedEvent[], pick: (e: FlexEvent) => boolean) => log.filter((l) => pick(l.event)).map((l) => consensusMs(l.consensusTimestamp));

/** Round starts are the grid agent's `need` events; guard tests are rewards logged under a `guard-test-` round. */
export async function checkPublic(cfg: MarketConfig, kind: "round" | "guard", env: NodeJS.ProcessEnv = process.env, now = new Date()): Promise<Gate> {
  const log = await readTopicEvents(mirrorBaseUrl(cfg.network), cfg.topicId);
  const l = publicLimits(env);
  return kind === "round"
    ? roundGate(timesOf(log, (e) => e.t === "need"), now.getTime(), l)
    : guardGate(timesOf(log, (e) => e.t === "reward" && e.round.startsWith("guard-test-")), now.getTime(), l);
}
