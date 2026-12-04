/**
 * Slice (d): give the market an ENS identity on Sepolia (ENSv2).
 *
 *   flexgrid.eth            registered via the ETHRegistrar, own Permissioned Resolver
 *   ├─ grid.flexgrid.eth    subnames issued from a UserRegistry the operator controls;
 *   ├─ ev.flexgrid.eth      each is a token owned by the agent's own address and points
 *   ├─ heatpump...          at its own resolver, where that agent may write exactly one key
 *   └─ ...                  (flexgrid.status). Records follow ENSIP-26 (agent-context).
 *
 * Idempotent: every step checks chain state first. Run: npm run ens:setup
 * A re-run does not bring back pruned agents; add --readmit to re-issue every configured name.
 * Needs ENS_OWNER_KEY with Sepolia ETH, ENS_PARENT_NAME, and the Hedera ids from bootstrap.
 */
import "dotenv/config";
import { parseEther, zeroAddress, type Address } from "viem";
import { FLEET } from "../src/lib/agents/fleet";
import { loadMarketConfig } from "../src/lib/hedera/config";
import { agentRecords, AGENT_WRITABLE_KEY, gridRecords, KEY, parentRecords, recordCalls, type MarketRefs } from "../src/lib/ens/records";
import {
  ensureResolver,
  ensureUserRegistry,
  evmAddressOf,
  authorizeTextKey,
  parentState,
  readText,
  readFleet,
  registerEthName,
  registerSubname,
  sepoliaClients,
  subnameStatus,
  writeTexts,
} from "../src/lib/ens/chain";
import { ENS_V2_SEPOLIA, STATUS } from "../src/lib/ens/contracts";

const ONE_YEAR = 365n * 24n * 3600n;
const AGENT_GAS_ETH = "0.003";
const scan = (x: string) => `https://sepolia.etherscan.io/${x.length === 66 ? "tx" : "address"}/${x}`;

async function main() {
  const ownerKey = process.env.ENS_OWNER_KEY;
  if (!ownerKey) throw new Error("ENS_OWNER_KEY is not set");
  const parent = process.env.ENS_PARENT_NAME || "flexgrid.eth";
  const cfg = loadMarketConfig();
  const { pub, wallet, owner } = sepoliaClients(process.env.SEPOLIA_RPC_URL, ownerKey);
  const refs: MarketRefs = { parent, network: cfg.network, tokenId: cfg.tokenId, topicId: cfg.topicId, webUrl: process.env.PUBLIC_URL || undefined };
  const allLabels = ["grid", ...FLEET.filter((d) => cfg.agents[d.label]).map((d) => d.label)];
  // A re-run keeps pruned agents out: it only (re)issues names still in the published fleet,
  // unless --readmit is passed.
  const published = process.argv.includes("--readmit") ? null : await readText(pub, parent, KEY.fleet);
  const fleetLabels = published ? allLabels.filter((l) => published.split(",").includes(l)) : allLabels;
  if (published && fleetLabels.length < allLabels.length) console.log(`Not re-issuing pruned: ${allLabels.filter((l) => !fleetLabels.includes(l)).join(", ")} (use --readmit)`);
  const bal = await pub.getBalance({ address: owner });
  console.log(`Operator ${owner}, ${(Number(bal) / 1e18).toFixed(4)} Sepolia ETH`);

  // 1. Parent resolver (records seeded at deploy) and subname registry.
  const parentResolver = await ensureResolver(pub, wallet, owner, recordCalls(parent, parentRecords(refs, fleetLabels)));
  console.log(`resolver for ${parent}: ${parentResolver.address}${parentResolver.deployed ? " (deployed)" : ""}`);
  const registry = await ensureUserRegistry(pub, wallet, parent);
  console.log(`subname registry: ${registry.address}${registry.deployed ? " (deployed)" : ""}`);

  // 2. The .eth name itself.
  let p = await parentState(pub, parent);
  if (p.available) {
    console.log(`registering ${parent} for one year (paid in Sepolia test USDC)...`);
    const tx = await registerEthName(pub, wallet, { label: p.label, subregistry: registry.address, resolver: parentResolver.address, durationSec: ONE_YEAR, say: (s) => console.log(`  ${s}`) });
    console.log(`  registered: ${scan(tx)}`);
    // Public RPC nodes can lag a block behind the receipt; wait until the expiry is visible.
    for (let i = 0; i < 20 && (p.available || p.expiry === 0n); i++) {
      await new Promise((r) => setTimeout(r, 3000));
      p = await parentState(pub, parent);
    }
  } else {
    console.log(`${parent} already registered, expires ${new Date(Number(p.expiry) * 1000).toISOString().slice(0, 10)}`);
    if (p.subregistry.toLowerCase() !== registry.address.toLowerCase() || p.resolver.toLowerCase() !== parentResolver.address.toLowerCase())
      throw new Error(`${parent} points elsewhere (subregistry ${p.subregistry}, resolver ${p.resolver}); is ENS_OWNER_KEY its owner?`);
  }

  if (p.expiry <= BigInt(Math.floor(Date.now() / 1000))) throw new Error(`${parent} has no future expiry yet; re-run in a minute`);

  // 3. One resolver and one subname per agent.
  const members: { label: string; evm: Address; texts: ReturnType<typeof gridRecords> }[] = [
    { label: "grid", evm: evmAddressOf(cfg.grid.key.toStringRaw()), texts: gridRecords(refs, cfg.grid.accountId.toString()) },
    ...FLEET.filter((d) => cfg.agents[d.label]).map((d) => ({
      label: d.label,
      evm: evmAddressOf(cfg.agents[d.label].key.toStringRaw()),
      texts: agentRecords(refs, d, cfg.agents[d.label].accountId.toString()),
    })),
  ];
  for (const m of members.filter((x) => fleetLabels.includes(x.label))) {
    const name = `${m.label}.${parent}`;
    const res = await ensureResolver(pub, wallet, m.evm, recordCalls(name, m.texts, m.evm));
    const fresh = (await subnameStatus(pub, registry.address, m.label)) !== STATUS.REGISTERED;
    if (fresh && m.label !== "grid") await authorizeTextKey(pub, wallet, res.address, name, AGENT_WRITABLE_KEY, m.evm);
    const tx = await registerSubname(pub, wallet, { registry: registry.address, label: m.label, owner: m.evm, resolver: res.address, expiry: p.expiry });
    console.log(`${name.padEnd(24)} owner ${m.evm}  resolver ${res.address}${res.deployed ? " (new)" : ""}  ${tx ? "registered" : "already registered"}`);
  }

  // 4. A little Sepolia ETH for each load agent, so it can pay for writing its own status.
  for (const m of members.filter((x) => x.label !== "grid" && fleetLabels.includes(x.label))) {
    if ((await pub.getBalance({ address: m.evm })) < parseEther("0.001")) {
      const hash = await wallet.sendTransaction({ to: m.evm, value: parseEther(AGENT_GAS_ETH), chain: wallet.chain, account: wallet.account });
      await pub.waitForTransactionReceipt({ hash });
      console.log(`funded ${m.label} with ${AGENT_GAS_ETH} Sepolia ETH for its status writes`);
    }
  }

  // 5. Keep the published fleet list current (re-admits nobody: it lists who is registered now).
  if (!parentResolver.deployed) await writeTexts(pub, wallet, parentResolver.address, parent, parentRecords(refs, fleetLabels));

  // 6. Read everything back through the Universal Resolver, like any ENS client would.
  console.log("\nRead back through ENS:");
  for (const f of await readFleet(pub, parent)) console.log(`  ${f.name.padEnd(24)} ${f.address ?? "-"}  role=${f.role}  hedera=${f.hederaAccount}  status=${f.status}`);
  console.log(`\nENS app: https://sepolia.app.ens.domains/${parent}`);
  console.log(`Registrar ${ENS_V2_SEPOLIA.ethRegistrar}, registry ${registry.address === zeroAddress ? "-" : registry.address}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
