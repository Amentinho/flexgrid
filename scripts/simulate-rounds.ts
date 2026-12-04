/**
 * Offline preview of the market: no network, no LLM, no tokens spent.
 * Plays N rounds with fixed placeholder bids (real agents arrive in slice c) through the
 * real auction, SIMULATED meter, verification, escrow plan and prune rule.
 *
 *   npx tsx scripts/simulate-rounds.ts [rounds] [seed]
 */
import { clearAuction, type Bid } from "../src/lib/market/auction";
import { resolveRound } from "../src/lib/market/resolve";
import type { History } from "../src/lib/market/verify";
import { fromUnits, toUnits } from "../src/lib/hedera/escrow";

const rounds = Number(process.argv[2] ?? 6);
const seed = process.argv[3] ?? process.env.SIM_SEED ?? "42";

const placeholderBids: Bid[] = [
  { agent: "ev", kW: 8, priceUnits: toUnits("14.00") },
  { agent: "heatpump", kW: 4, priceUnits: toUnits("9.50") },
  { agent: "boiler", kW: 2.5, priceUnits: toUnits("4.00") },
  { agent: "workshop", kW: 12, priceUnits: toUnits("12.00") },
];

const histories: Record<string, History> = {};
const pruned = new Set<string>();

console.log(`FLEXGRID offline preview, seed ${seed}. Meter readings are SIMULATED.\n`);
for (let i = 1; i <= rounds; i++) {
  const round = `sim-${String(i).padStart(3, "0")}`;
  const bids = placeholderBids.filter((b) => !pruned.has(b.agent));
  const award = clearAuction({ kW: 20, capUnits: toUnits("40.00") }, bids);
  console.log(`${round}  need 20 kW, cap 40.00 FLEX -> ${award.status}, ${award.coveredKW} kW for ${fromUnits(award.totalUnits)} FLEX`);

  const outcomes = resolveRound(
    {
      round,
      seed,
      hours: 1,
      grid: "grid",
      escrow: "escrow",
      accounts: Object.fromEntries(placeholderBids.map((b) => [b.agent, b.agent])),
      ensName: (a) => `${a}.flexgrid.eth`,
      histories,
      approvalThresholdUnits: toUnits("50.00"),
    },
    award,
  );
  for (const o of outcomes) {
    histories[o.agent] = o.history;
    const v = o.verification;
    const mark = v.ok ? "verified" : "FAILED  ";
    const money = v.ok ? `paid ${fromUnits(o.transfer.units)}` : `bond forfeited, ${fromUnits(o.transfer.units)} back to grid`;
    console.log(`   ${o.agent.padEnd(9)} committed ${v.committedKWh} kWh, delivered ${v.deliveredKWh} kWh (${Math.round(v.ratio * 100)}%) ${mark} ${money}`);
    if (o.standing.prune) {
      pruned.add(o.agent);
      console.log(`   >>> ${o.agent}.flexgrid.eth PRUNED (${o.standing.failuresInWindow} failures in last 3 rounds)`);
    }
  }
}
