/** One STELLAR testnet round from the command line: `npm run stellar:round` (add `-- --home C...` for a wallet). */
import { config as dotenv } from "dotenv";
import { claudeBidder } from "../src/lib/agents/llm";
import { loadStellarConfig } from "../src/lib/stellar/config";
import { runStellarRound } from "../src/lib/stellar/round";

dotenv({ path: process.env.STELLAR_ENV_FILE || ".env", quiet: true });
const i = process.argv.indexOf("--home");
await runStellarRound({ cfg: loadStellarConfig(), llm: claudeBidder(), home: i > 0 ? process.argv[i + 1] : undefined, unlimited: true, say: console.log });
