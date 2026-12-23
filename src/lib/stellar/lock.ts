/** One round at a time: two would use the operator account at once and clash on its sequence number. */
let running = false;

/** Returns a release function, or null if a round is already running on this server. */
export function takeRound(): (() => void) | null {
  if (running) return null;
  running = true;
  return () => {
    running = false;
  };
}
