/**
 * One market round on STELLAR testnet:
 *   grid need (Red Eléctrica) -> load agents bid -> reverse auction -> FlexEscrow records the winners
 *   -> SIMULATED meters sign their readings -> the verifier submits them -> the contract checks them and pays.
 * The planning, auction and device models are shared with the Hedera market; settlement is separate.
 */
import { explainLoss } from "./explain";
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
import { roundAllowed } from "./limits";
import { signReading } from "./meter";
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
  /** The same progress as `say`, as data. */
  on?: (event: RoundEvent) => void;
}

export type RoundEvent =
  | { type: "need"; kW: number; hours: number; peakEurPerMWh: number; meanEurPerMWh: number }
  | { type: "bids"; bids: { device: string; kW: number; pricePerKWh: number }[] }
  | { type: "auction"; winners: string[] }
  | { type: "opened"; id: bigint; deposit: string; token: string; hash: string }
  | { type: "metered"; device: string; normalWh: bigint; usedWh: bigint; cause: string }
  | { type: "paid"; payouts: { device: string; amount: string }[]; token: string; hash: string };

const tx = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

export async function runStellarRound(d: StellarRoundDeps): Promise<{ id: bigint | null }> {
  const { cfg } = d;
  const say = d.say ?? (() => {});
  const on = d.on ?? (() => {});
  const s = server(cfg.rpcUrl);
  const operator = Keypair.fromSecret(cfg.operatorKey);
  const verifier = Keypair.fromSecret(cfg.verifierKey);
  const escrow = escrowReader(s, operator.publicKey(), cfg.contractId);
  const now = d.now ?? new Date();
  const nowS = Math.floor(now.getTime() / 1000);
  const money = (u: bigint) => `${formatToken(u)} ${cfg.tokenCode}`;

  if (!d.unlimited) {
    const gate = roundAllowed(await escrow.stats(), nowS, cfg);
    if (!gate.ok) throw new Error(gate.error);
  }
  // A round that broke after opening keeps its deposit until the deadline: take any such deposits back.
  for (const r of await escrow.rounds()) {
    if (r.state === "Open" && Number(r.deadline) < nowS) {
      const sent = await invoke(s, operator, cfg.contractId, "refund", [sc.u64(r.id)]);
      say(`Refunded unfinished round ${r.id}: ${money(r.deposit)}  ${tx(sent.hash)}`);
    }
  }

  const device = d.home ? ((await escrow.account(d.home))?.device ?? null) : null;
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
  const prices = grid.prices.points.map((p) => p.eurPerMWh);
  const inWindow = grid.prices.points.filter((p) => p.start >= win.start && p.start < win.end).map((p) => p.eurPerMWh);
  on({ type: "need", kW: need.kW, hours, peakEurPerMWh: Math.max(...(inWindow.length ? inWindow : prices)), meanEurPerMWh: prices.reduce((a, b) => a + b, 0) / prices.length });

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
  on({ type: "bids", bids: bids.map((b) => ({ device: b.agent, kW: b.kW, pricePerKWh: Number(b.priceUnits) / 100 / (b.kW * hours) })) });
  const award = clearAuction({ kW: need.kW, capUnits: budget }, bids);
  if (!award.winners.length) {
    say("Auction: no winner this round.");
    if (device) say(explainLoss(device, { kW: need.kW, capUnits: budget }, bids, award, money));
    return { id: null };
  }
  on({ type: "auction", winners: award.winners.map((w) => w.agent) });
  say(`Auction: ${award.status}, winners ${award.winners.map((w) => w.agent).join(", ")}.`);
  if (device && !award.winners.some((w) => w.agent === device)) say(explainLoss(device, { kW: need.kW, capUnits: budget }, bids, award, money));

  // 3. Escrow: deposit and record the winners, in one transaction.
  const winners = award.winners.map((w) => {
    const wh = committedWh(w.kW, hours);
    return { label: w.agent, kW: w.kW, committedWh: wh, pricePerKWh: pricePerKWh(w.priceUnits, wh), account: w.agent === device ? d.home! : cfg.agents[w.agent] };
  });
  const deposit = winners.reduce((sum, w) => sum + payout(w.pricePerKWh, w.committedWh, w.committedWh), 0n);
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
  const opened = await invoke(s, operator, cfg.contractId, "open", [sc.address(cfg.tokenId), sc.i128(deposit), sc.u64(deadline), sc.bool(!!d.replay), sc.offers(winners)]);
  const id = opened.value as bigint;
  const names = winners.map((w) => (w.label === device ? `${w.label} (your wallet)` : w.label)).join(", ");
  say(`Operator deposited ${money(deposit)} for round ${id}: ${names}  ${tx(opened.hash)}`);

  on({ type: "opened", id, deposit: formatToken(deposit, 2), token: cfg.tokenCode, hash: opened.hash });

  // 4. SIMULATED meters, seeded by a ledger hash nobody knew when bidding.
  const seed = (await s.getLedgers({ startLedger: opened.ledger, pagination: { limit: 1 } })).ledgers[0].hash;
  const events = (d.ownerEvents ?? []).filter((l) => OWNER_EVENTS[l]);
  say(`Simulated meter seeded from ledger ${opened.ledger} (${seed.slice(0, 12)}…)`);
  const wattHours = (kWh: number) => BigInt(Math.max(0, Math.round(kWh * 1000)));
  const readings = winners.map((w) => {
    const r = simulateDeviceDelivery({ seed, round: String(id), device: FLEET.find((x) => x.label === w.label)!, window: win, committedKW: w.kW, now: at, ownerEvent: events.includes(w.label) });
    // Each meter signs its own reading with its own key (held by this demo server).
    const signed = signReading(cfg.meterSecret, { contractId: cfg.contractId, round: id, account: w.account, device: w.label, normalWh: wattHours(r.beforeKWh), usedWh: wattHours(r.afterKWh) });
    const saved = signed.normalWh > signed.usedWh ? signed.normalWh - signed.usedWh : 0n;
    say(`  ${w.label}: meter signed ${Number(signed.usedWh) / 1000} kWh used against ${Number(signed.normalWh) / 1000} normal, saved ${Number(saved) / 1000} (simulated: ${r.cause})`);
    on({ type: "metered", device: w.label, normalWh: signed.normalWh, usedWh: signed.usedWh, cause: r.cause });
    return { ...w, ...signed, saved };
  });

  // 5. The verifier settles.
  const settled = await invoke(s, verifier, cfg.contractId, "settle", [sc.u64(id), sc.readings(readings)]);
  for (const r of readings) say(`Paid ${r.label}${r.label === device ? " (your wallet)" : ""}: ${money(payout(r.pricePerKWh, r.saved, r.committedWh))}`);
  say(`Contract checked the meter signatures and paid; remainder returned to the operator  ${tx(settled.hash)}`);
  on({ type: "paid", payouts: readings.map((r) => ({ device: r.label, amount: formatToken(payout(r.pricePerKWh, r.saved, r.committedWh), 4) })), token: cfg.tokenCode, hash: settled.hash });
  return { id };
}
