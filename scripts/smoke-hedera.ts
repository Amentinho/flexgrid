/**
 * End-to-end check of slice (a) on testnet, with tiny amounts:
 * one award (payment + bond locked in escrow), one verified settle, one failed penalty,
 * every step logged to HCS, then the log is read back from the mirror node.
 */
import "dotenv/config";
import { loadMarketConfig, mirrorBaseUrl } from "../src/lib/hedera/config";
import { clientFor } from "../src/lib/hedera/client";
import { executeTransfer, fromUnits, planLocks, planSettlement, toUnits } from "../src/lib/hedera/escrow";
import { logEvent } from "../src/lib/hcs/logger";
import { readTopicEvents } from "../src/lib/hcs/mirror";

async function main() {
  const cfg = loadMarketConfig();
  const op = clientFor(cfg.network, cfg.operator);
  const gridC = clientFor(cfg.network, cfg.grid);
  const escrowC = clientFor(cfg.network, cfg.escrow);
  const round = `smoke-${Math.floor(Date.now() / 1000)}`;
  const log = (e: Parameters<typeof logEvent>[2]) => logEvent(op, cfg.topicId, e);

  const cases = [
    { name: "ev", verified: true },
    { name: "workshop", verified: false },
  ];
  const price = toUnits("1.00");

  for (const c of cases) {
    const agent = cfg.agents[c.name];
    const agentC = clientFor(cfg.network, agent);
    const parties = { grid: cfg.grid.accountId.toString(), escrow: cfg.escrow.accountId.toString(), agent: agent.accountId.toString() };
    const ens = `${c.name}.flexgrid.eth`;

    const [payLock, bondLock] = planLocks(parties, round, price);
    const payTx = await executeTransfer(gridC, cfg.tokenId, payLock);
    await log({ v: 1, t: "escrow", round, agent: ens, kind: "payment-lock", amount: fromUnits(payLock.units), tx: payTx });
    const bondTx = await executeTransfer(agentC, cfg.tokenId, bondLock);
    await log({ v: 1, t: "escrow", round, agent: ens, kind: "bond-lock", amount: fromUnits(bondLock.units), tx: bondTx });

    const release = planSettlement(parties, round, price, c.verified);
    const relTx = await executeTransfer(escrowC, cfg.tokenId, release);
    if (c.verified) {
      await log({ v: 1, t: "settle", round, agent: ens, paid: fromUnits(price), bondReturned: fromUnits(bondLock.units), tx: relTx });
    } else {
      await log({ v: 1, t: "penalty", round, agent: ens, bondForfeited: fromUnits(bondLock.units), refunded: fromUnits(price), tx: relTx, failures: 1 });
    }
    console.log(`${c.name}: ${c.verified ? "settled" : "penalised"}  pay ${payTx}  bond ${bondTx}  release ${relTx}`);
    agentC.close();
  }

  // Read the round back from the mirror node (it lags consensus by a few seconds).
  const mirror = mirrorBaseUrl(cfg.network);
  for (let i = 0; i < 10; i++) {
    const events = (await readTopicEvents(mirror, cfg.topicId)).filter((e) => e.event.round === round);
    if (events.length >= 6) {
      console.log(`\nMirror node has ${events.length} events for ${round}:`);
      for (const e of events) console.log(`  #${e.seq} ${e.event.t} ${"agent" in e.event ? e.event.agent : ""}`);
      break;
    }
    await new Promise((r) => setTimeout(r, 3000));
    if (i === 9) console.log(`Mirror node shows ${events.length}/6 events so far; check again shortly.`);
  }
  console.log(`\nTopic on HashScan: https://hashscan.io/${cfg.network}/topic/${cfg.topicId}`);
  for (const c of [op, gridC, escrowC]) c.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
