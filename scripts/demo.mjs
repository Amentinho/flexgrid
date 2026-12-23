// `npm run demo`: the Stellar app on its own, on this machine (it installs the dependencies first if needed).
// Without keys it is read-only and shows the deployed contract's real testnet data; with the keys that
// `npm run stellar:setup` writes to .env it can run rounds.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";

if (!existsSync("node_modules/next")) {
  const { status } = spawnSync("npm", ["ci"], { stdio: "inherit", shell: process.platform === "win32" });
  if (status !== 0) process.exit(status ?? 1);
}
const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
console.log("FLEXGRID on Stellar. Open the address shown below (the judge demo is at /stellar/demo).");
spawn(process.execPath, [next, "dev", ...process.argv.slice(2)], { stdio: "inherit", env: { ...process.env, PRODUCT: "stellar" } }).on("exit", (code) => process.exit(code ?? 0));
