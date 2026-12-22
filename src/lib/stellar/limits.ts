/**
 * Rate limits for the open demo, so visitors cannot drain the testnet money. The contract keeps the two
 * numbers needed (when the last round opened, and how many opened that day), so there is no database.
 */
import type { Stats } from "./escrow";

export function roundAllowed(stats: Stats, nowS: number, l: { cooldownS: number; roundsPerDay: number }): { ok: true } | { ok: false; error: string; retryAfterS: number } {
  const since = nowS - Number(stats.lastOpenedAt);
  if (since < l.cooldownS) {
    const s = l.cooldownS - since;
    return { ok: false, error: `A round ran moments ago. Try again in ${s} s.`, retryAfterS: s };
  }
  const day = Math.floor(nowS / 86_400);
  if (Number(stats.day) === day && stats.today >= l.roundsPerDay) {
    return { ok: false, error: `The demo's limit of ${l.roundsPerDay} rounds a day is used up.`, retryAfterS: (day + 1) * 86_400 - nowS };
  }
  return { ok: true };
}
