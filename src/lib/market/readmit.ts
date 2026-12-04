import { clientFor } from "../hedera/client";
import { mirrorBaseUrl, type MarketConfig } from "../hedera/config";
import { logEvent } from "../hcs/logger";
import { readTopicEvents } from "../hcs/mirror";
import type { EnsMarket } from "../ens/market";
import { marketState } from "./state";

/**
 * Let a pruned agent back into the market. The operator re-issues its ENS subname (same resolver,
 * same records, status-write access restored, back in the fleet record) and logs a `readmit`
 * event to HCS, which clears it from the pruned set and resets its failure history.
 */
export async function readmitAgent(d: {
  cfg: MarketConfig;
  ens?: EnsMarket;
  ensParent: string;
  label: string;
  reason?: string;
  now?: Date;
  say?: (line: string) => void;
}): Promise<{ agent: string; ensTx: string | null; hcs: boolean }> {
  const say = d.say ?? (() => {});
  if (!d.cfg.agents[d.label]) throw new Error(`unknown agent "${d.label}"`);
  const agent = `${d.label}.${d.ensParent}`;
  const state = marketState((await readTopicEvents(mirrorBaseUrl(d.cfg.network), d.cfg.topicId)).map((e) => e.event));
  const listed = d.ens ? await d.ens.fleet().catch(() => null) : null;
  const prunedInLog = state.pruned.has(agent);
  const missingInEns = Boolean(d.ens) && listed !== null && !listed.includes(d.label);
  if (!prunedInLog && !missingInEns) {
    say(`${agent}: already active, nothing to do`);
    return { agent, ensTx: null, hcs: false };
  }

  let ensTx: string | null = null;
  if (d.ens) {
    say(`${agent}: re-issuing the ENS subname and restoring its status key...`);
    ensTx = await d.ens.readmit(d.label);
    say(`${agent}: back in the ENS fleet${ensTx ? ` (${ensTx})` : ""}`);
  }
  if (prunedInLog) {
    const op = clientFor(d.cfg.network, d.cfg.operator);
    try {
      const round = `readmit-${Math.floor((d.now ?? new Date()).getTime() / 1000)}`;
      await logEvent(op, d.cfg.topicId, { v: 1, round, t: "readmit", agent, reason: d.reason?.slice(0, 200), ensTx: ensTx ?? undefined });
      say(`${agent}: readmit logged to HCS; failure history starts afresh`);
    } finally {
      op.close();
    }
  }
  return { agent, ensTx, hcs: prunedInLog };
}
