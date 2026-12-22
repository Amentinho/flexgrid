/**
 * Copies the variables the app needs from .env to the linked Vercel project (production),
 * through the Vercel CLI and stdin, so values never appear on screen or in shell history.
 * Keys and tokens are stored as Sensitive (write-only) variables.
 *   npx vercel link        # once, to pick the Vercel project
 *   npm run vercel:env     # then this
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parse } from "dotenv";

// The Stellar fleet and test-token keys are only used by setup on this machine, so they are not uploaded.
const SKIP = new Set(["BOOTSTRAP_HBAR_PER_ACCOUNT", "NODE_ENV", "STELLAR_ISSUER_KEY", ...["EV", "HEATPUMP", "BOILER", "WORKSHOP"].map((a) => `STELLAR_AGENT_${a}_KEY`)]);
const isSecret = (name: string) => /(_KEY|_TOKEN|SECRET)$|KEYS_JSON|RPC_URL/.test(name);

const env = parse(readFileSync(".env"));
const names = Object.keys(env).filter((n) => env[n] !== "" && !SKIP.has(n));
let failed = 0;
for (const name of names) {
  const args = ["-y", "vercel@68.6.0", "env", "add", name, "--environment", "production", "--force", "--yes", isSecret(name) ? "--sensitive" : "--no-sensitive"];
  const r = spawnSync("npx", args, { input: env[name], encoding: "utf8" });
  const ok = r.status === 0;
  if (!ok) failed++;
  // Print only the name and the CLI's error text, never the value.
  console.log(`${ok ? "✓" : "✕"} ${name}${isSecret(name) ? " (sensitive)" : ""}${ok ? "" : `: ${(r.stderr || r.stdout).trim().split("\n").pop()}`}`);
}
console.log(failed ? `${failed} variable(s) failed` : `${names.length} variables set for production`);
process.exit(failed ? 1 : 0);
