/**
 * One market round on STELLAR testnet:
 *   grid need (Red Eléctrica) -> load agents bid -> reverse auction -> FlexEscrow records the winners
 *   -> SIMULATED meter -> the verifier authorises the saved energy -> the contract pays in EURC.
 * The planning, auction and device models are shared with the Hedera market; settlement is separate.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { assessFeasibility } from "../agents/feasibility";
import { FLEET } from "../agents/fleet";
import { planNeedSpain } from "../agents/grid";
import type { BidLLM } from "../agents/bidder";
import { getSpainGrid, recordedSpain, type SpainGrid } from "../data/ree";
import { getWeather, meanTemp } from "../data/weather";
import { clearAuction, type Bid } from "../market/auction";
import { OWNER_EVENTS, simulateDeviceDelivery } from "../sim/devices";
import { decideStellarBid } from "./bidding";
import { invoke, read, sc, server } from "./chain";
import type { StellarConfig } from "./config";
import { escrowReader } from "./escrow";
import { roundAllowed, roundId } from "./limits";
import { committedWh, formatToken, payout, pricePerKWh, UNITS_PER_CENT } from "./money";

export interface StellarRoundDeps {
  cfg: StellarConfig;
  llm?: BidLLM | null;
  /** Household wallet playing its device in this round: that device's payout goes to the wallet. */
  home?: string;
  ownerEvents?: string[];
  /** Skip the open-demo limits (admin and local runs). */
  unlimited?: boolean;
  now?: Date;
  /** Plan from this grid data instead of the live feed (used by replays). */
  grid?: { data: SpainGrid; at: Date };
  /** Marks the round as a replay on chain. */
  replay?: boolean;
  /** Outdoor temperature to assume instead of the live forecast. */
  outdoorC?: number;
  say?: (line: string) => void;
}

const tx = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

export async function runStellarRound(d: StellarRoundDeps): Promise<{ id: bigint | null }> {
  const { cfg } = d;
  const say = d.say ?? (() => {});
  const s = server(cfg.rpcUrl);
  const operator = Keypair.fromSecret(cfg.operatorKey);
  const verifier = Keypair.fromSecret(cfg.verifierKey);
  const escrow = escrowReader(s, operator.publicKey(), cfg.contractId);
  const now = d.now ?? new Date();
  const nowS = Math.floor(now.getTime() / 1000);
  const money = (u: bigint) => `${formatToken(u)} ${cfg.tokenCode}`;

  const recent = await escrow.recent();
  if (!d.unlimited) {
    const gate = roundAllowed(recent, nowS, cfg);
    if (!gate.ok) throw new Error(gate.error);
  }
  // A round that broke after opening keeps its deposit until the deadline: take any such deposits back.
  for (const id of recent.slice(-5)) {
    const r = await escrow.round(id);
    if (r.state === "Open" && Number(r.deadline) < nowS) {
      const sent = await invoke(s, operator, cfg.contractId, "refund", [sc.u64(id)]);
      say(`Refunded unfinished round ${id}: ${money(r.deposit)}  ${tx(sent.hash)}`);
    }
  }

  const device = d.home ? await escrow.homeDevice(d.home) : null;
  if (d.home && !device) throw new Error("This wallet has no device yet. Create one on the household screen.");

  // 1. The grid agent's need.
  const at = d.grid?.at ?? now;
  const grid = d.grid?.data ?? (await getSpainGrid({ now: at }));
  // A replay must only ever use its own day; a live round may fall back to the recording.
  const need = planNeedSpain(grid, at) ?? (d.grid ? null : planNeedSpain(recordedSpain(at), at));
  if (!need) {
    say("No stressed hour: no flexibility needed.");
    return { id: null };
  }
  const outdoorC = d.outdoorC ?? meanTemp((await getWeather({ now: at, place: "barcelona" })).hours, need.window.start, need.window.end);
  const win = { start: need.window.start, end: need.window.end, outdoorC };
  const hours = (win.end.getTime() - win.start.getTime()) / 3_600_000;
  const balance = (await read(s, operator.publicKey(), cfg.tokenId, "balance", [sc.address(operator.publicKey())])) as bigint;
  const budget = [need.capUnits, cfg.maxRoundUnits / UNITS_PER_CENT, balance / UNITS_PER_CENT].reduce((a, b) => (b < a ? b : a));
  if (budget <= 0n) throw new Error(`The operator holds no ${cfg.tokenCode}. Fund ${operator.publicKey()} first.`);
  say(`Grid agent: needs ${need.kW} kW, budget ${money(budget * UNITS_PER_CENT)}. ${need.signal}`);

  // 2. Bids, then the reverse auction.
  const bids: Bid[] = [];
  for (const { dev, bid } of await Promise.all(
    FLEET.map(async (dev) => ({
      dev,
      bid: await decideStellarBid(
        {
          round: "stellar",
          ensName: dev.label,
          device: dev,
          need: { kW: need.kW, capUnits: budget, pricePerKWh: need.pricePerKWh, start: win.start, end: win.end, signal: need.signal },
          feasibility: assessFeasibility(dev, win, at),
          hours,
          balanceUnits: 1_000_000n, // no bond on Stellar
          recentClearingPerKWh: [],
          history: [],
        },
        d.llm,
      ),
    })),
  )) {
    const yours = dev.label === device ? " (your device)" : "";
    say(bid.bid ? `  ${dev.label}${yours}: ${bid.bid.kW} kW at ${bid.pricePerKWh}/kWh [${bid.decidedBy}]` : `  ${dev.label}${yours}: no bid`);
    if (bid.bid) bids.push({ ...bid.bid, agent: dev.label });
  }
  const award = clearAuction({ kW: need.kW, capUnits: budget }, bids);
  if (!award.winners.length) {
    say("Auction: no winner this round.");
    return { id: null };
  }
  say(`Auction: ${award.status}, winners ${award.winners.map((w) => w.agent).join(", ")}.`);
  if (device && !award.winners.some((w) => w.agent === device)) say(`Your ${device} did not win this round, so your wallet is not paid.`);

  // 3. Escrow: deposit, then record each winner.
  const winners = award.winners.map((w) => {
    const wh = committedWh(w.kW, hours);
    return { label: w.agent, kW: w.kW, wh, price: pricePerKWh(w.priceUnits, wh), account: w.agent === device ? d.home! : cfg.agents[w.agent] };
  });
  const deposit = winners.reduce((sum, w) => sum + payout(w.price, w.wh, w.wh), 0n);
  let id = roundId(Math.floor(Date.now() / 1000), !!d.replay);
  while (recent.includes(id)) id += 1n;
  const opened = await invoke(s, operator, cfg.contractId, "open", [sc.u64(id), sc.address(cfg.tokenId), sc.i128(deposit), sc.u64(BigInt(Math.floor(Date.now() / 1000) + 3600))]);
  say(`Operator deposited ${money(deposit)} (round ${id})  ${tx(opened.hash)}`);
  let lastLedger = opened.ledger;
  for (const w of winners) {
    const sent = await invoke(s, operator, cfg.contractId, "record_winner", [sc.u64(id), sc.address(w.account), sc.i128(w.price), sc.u64(w.wh)]);
    lastLedger = sent.ledger;
    say(`Recorded ${w.label}${w.label === device ? " (your wallet)" : ""}  ${tx(sent.hash)}`);
  }

  // 4. SIMULATED meter, seeded by a ledger hash nobody knew when bidding.
  const seed = (await s.getLedgers({ startLedger: lastLedger, pagination: { limit: 1 } })).ledgers[0].hash;
  const events = (d.ownerEvents ?? []).filter((l) => OWNER_EVENTS[l]);
  say(`Simulated meter seeded from ledger ${lastLedger} (${seed.slice(0, 12)}…)`);
  const readings = winners.map((w) => {
    const r = simulateDeviceDelivery({ seed, round: String(id), device: FLEET.find((x) => x.label === w.label)!, window: win, committedKW: w.kW, now: at, ownerEvent: events.includes(w.label) });
    const saved = BigInt(Math.max(0, Math.round((r.beforeKWh - r.afterKWh) * 1000)));
    say(`  ${w.label}: saved ${Number(saved) / 1000} of ${Number(w.wh) / 1000} kWh (simulated: ${r.cause})`);
    return { ...w, saved };
  });

  // 5. The verifier settles.
  const settled = await invoke(s, verifier, cfg.contractId, "settle", [sc.u64(id), sc.readings(readings.map((r) => ({ account: r.account, wh: r.saved })))]);
  for (const r of readings) say(`Paid ${r.label}${r.label === device ? " (your wallet)" : ""}: ${money(payout(r.price, r.saved, r.wh))}`);
  say(`Verifier settled, remainder returned to the operator  ${tx(settled.hash)}`);
  return { id };
}
