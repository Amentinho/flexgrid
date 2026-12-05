/**
 * Let pruned agents back into the market (re-issues their ENS subname, logs `readmit` to HCS).
 *   npm run readmit -- workshop boiler
 */
import "dotenv/config";
import { governedMarketFromEnv } from "../src/lib/blox/market";
import { ensMarketFromEnv } from "../src/lib/ens/market";
import { loadMarketConfig } from "../src/lib/hedera/config";
import { readmitAgent } from "../src/lib/market/readmit";

async function main() {
  const labels = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  if (!labels.length) throw new Error("usage: npm run readmit -- <agent> [agent...]   e.g. workshop boiler");
  const cfg = loadMarketConfig();
  const keys = Object.fromEntries(Object.entries(cfg.agents).map(([l, a]) => [l, a.key.toStringRaw()]));
    const ens = ensMarketFromEnv(process.env, keys);
    const blox = governedMarketFromEnv(process.env, keys);
  const ensParent = process.env.ENS_PARENT_NAME || "flexgrid.eth";
  for (const label of labels) await readmitAgent({ cfg, ens, blox, ensParent, label, reason: "readmitted by the market operator", say: console.log });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
