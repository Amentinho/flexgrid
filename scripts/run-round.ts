/**
 * Run one live market round on Hedera testnet.
 *   npm run round                 # plan from live grid data; skip if no hour is stressed
 *   npm run round -- --force      # if no hour is stressed, use the recorded (labelled) day
 *   npm run round -- --approve    # also sign large vault payouts at once (demo only)
 *   npm run round -- --no-ens     # skip ENS (fleet from config, no subname pruning or status writes)
 *   npm run round -- --no-blox    # skip the governed Bloxchain reward leg
 *   npm run round -- --event=ev --event=workshop   # trigger simulated owner events for those devices
 * Meter readings are SIMULATED (seeded by SIM_SEED).
 */
import "dotenv/config";
import { roundDepsFromEnv } from "../src/lib/dashboard/admin";
import { runRound } from "../src/lib/market/round";

const args = new Set(process.argv.slice(2));

async function main() {
  const deps = roundDepsFromEnv(process.env, { force: args.has("--force"), autoApprove: args.has("--approve"), ens: !args.has("--no-ens"), blox: !args.has("--no-blox"), ownerEvents: [...args].filter((a) => a.startsWith("--event=")).map((a) => a.slice(8)), say: (l) => console.log(l) });
  console.log(deps.llm ? `Bidding with Claude (${process.env.LLM_MODEL ?? "claude-opus-5-5"}).` : "No ANTHROPIC_API_KEY: agents use the rule-based fallback bid.");
  const s = await runRound(deps);
  const waiting = s.outcomes.filter((o) => o.schedule && !o.approved);
  if (waiting.length) console.log(`\n${waiting.length} payout(s) wait for approval. Approve with:  npm run approve -- ${waiting.map((o) => o.schedule).join(" ")}`);
  console.log(`\nAudit log: https://hashscan.io/${deps.cfg.network}/topic/${deps.cfg.topicId}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
