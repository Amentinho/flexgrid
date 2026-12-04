/**
 * Run one live market round on Hedera testnet.
 *   npm run round                 # plan from live grid data; skip if no hour is stressed
 *   npm run round -- --force      # if no hour is stressed, use the recorded (labelled) day
 *   npm run round -- --approve    # also sign large vault payouts at once (demo only)
 *   npm run round -- --no-ens     # skip ENS (fleet from config, no subname pruning or status writes)
 * Meter readings are SIMULATED (seeded by SIM_SEED).
 */
import "dotenv/config";
import { claudeBidder } from "../src/lib/agents/llm";
import { loadMarketConfig, parseKey } from "../src/lib/hedera/config";
import { toUnits } from "../src/lib/hedera/escrow";
import { runRound } from "../src/lib/market/round";
import { ensMarketFromEnv } from "../src/lib/ens/market";

const args = new Set(process.argv.slice(2));

async function main() {
  const cfg = loadMarketConfig();
  const llm = claudeBidder();
  console.log(llm ? `Bidding with Claude (${process.env.LLM_MODEL ?? "claude-opus-5-5"}).` : "No ANTHROPIC_API_KEY: agents use the rule-based fallback bid.");
  const s = await runRound({
    cfg,
    ensParent: process.env.ENS_PARENT_NAME || "flexgrid.eth",
    region: process.env.GRID_REGION === "GB" ? "GB" : "ES",
    seed: process.env.SIM_SEED ?? "42",
    thresholdUnits: toUnits(process.env.APPROVAL_THRESHOLD_FLEX ?? "1"),
    vault: process.env.VAULT_ACCOUNT_ID || undefined,
    approverKey: process.env.APPROVER_KEY ? parseKey(process.env.APPROVER_KEY) : undefined,
    autoApprove: args.has("--approve"),
    forceNeed: args.has("--force"),
    ens: args.has("--no-ens") ? undefined : ensMarketFromEnv(process.env, Object.fromEntries(Object.entries(cfg.agents).map(([l, a]) => [l, a.key.toStringRaw()]))),
    llm,
    say: (l) => console.log(l),
  });
  const waiting = s.outcomes.filter((o) => o.schedule && !o.approved);
  if (waiting.length) console.log(`\n${waiting.length} payout(s) wait for approval. Approve with:  npm run approve -- ${waiting.map((o) => o.schedule).join(" ")}`);
  console.log(`\nAudit log: https://hashscan.io/${cfg.network}/topic/${cfg.topicId}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
