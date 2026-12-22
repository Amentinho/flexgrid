/** The recorded day, for both the replay runner and its screen. REAL grid data (Red Eléctrica), no dates. */
import recorded from "../../../data/fixtures/stellar-replay-day.json";

export { recorded };
export const REPLAY_LABEL = "Real grid data, simulated meters";
export const replayPrices = () => recorded.prices;
