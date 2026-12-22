/**
 * Rate limits for the open demo, so visitors cannot drain the testnet EURC. Round ids are the Unix time the
 * round was opened, so the contract's own list of recent rounds is all the state needed (no database).
 */
/** Replayed rounds carry this bit, so the screens can label them from contract storage alone. */
const REPLAY_BIT = 1n << 40n;
export const roundId = (openedAtS: number, replay: boolean) => BigInt(openedAtS) | (replay ? REPLAY_BIT : 0n);
export const isReplay = (id: bigint) => (id & REPLAY_BIT) !== 0n;
export const openedAt = (id: bigint) => Number(id & (REPLAY_BIT - 1n));

export function roundAllowed(ids: bigint[], nowS: number, l: { cooldownS: number; roundsPerDay: number }): { ok: true } | { ok: false; error: string; retryAfterS: number } {
  const times = ids.map(openedAt).sort((a, b) => a - b);
  const last = times[times.length - 1] ?? 0;
  if (nowS - last < l.cooldownS) {
    const s = l.cooldownS - (nowS - last);
    return { ok: false, error: `A round ran moments ago. Try again in ${s} s.`, retryAfterS: s };
  }
  const day = times.filter((t) => nowS - t < 86_400);
  if (day.length >= l.roundsPerDay) {
    const s = day[day.length - l.roundsPerDay] + 86_400 - nowS;
    return { ok: false, error: `The demo's limit of ${l.roundsPerDay} rounds a day is used up.`, retryAfterS: s };
  }
  return { ok: true };
}
