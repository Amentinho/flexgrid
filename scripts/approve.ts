/**
 * Human approval of large payouts held in the 2-of-2 vault.
 *   npm run approve               # list payouts waiting for approval (read from HCS)
 *   npm run approve -- <id> ...   # sign those schedules with the approver key
 */
import "dotenv/config";
import { loadMarketConfig, mirrorBaseUrl, parseKey } from "../src/lib/hedera/config";
import { readTopicEvents } from "../src/lib/hcs/mirror";
import { approvePending } from "../src/lib/market/round";
import { marketState } from "../src/lib/market/state";

async function main() {
  const cfg = loadMarketConfig();
  const state = marketState((await readTopicEvents(mirrorBaseUrl(cfg.network), cfg.topicId)).map((e) => e.event));
  const ids = process.argv.slice(2);
  if (!ids.length) {
    if (!state.pendingApprovals.length) console.log("Nothing waiting for approval.");
    for (const a of state.pendingApprovals) console.log(`${a.schedule}  ${a.round}  ${a.agent}  ${a.release} ${a.amount} FLEX`);
    return;
  }
  const key = process.env.APPROVER_KEY;
  if (!key) throw new Error("APPROVER_KEY missing in .env");
  for (const id of ids) {
    const a = state.pendingApprovals.find((p) => p.schedule === id);
    if (!a) {
      console.log(`${id}: not pending (unknown, already approved, or the mirror node hasn't caught up yet)`);
      continue;
    }
    const r = await approvePending({ cfg, approverKey: parseKey(key) }, a);
    console.log(`${id}: ${r.ok ? `approved, payout executed ${r.tx}` : `not executed: ${r.error}`}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
