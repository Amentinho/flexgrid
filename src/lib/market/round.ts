import type { Client, PrivateKey } from "@hiero-ledger/sdk";
import { decideBid, type BidLLM, type BidResult } from "../agents/bidder";
import { approveBond, lockBond } from "../agents/bond";
import { assessFeasibility } from "../agents/feasibility";
import { FLEET } from "../agents/fleet";
import { planNeed, planNeedSpain, type NeedPlan } from "../agents/grid";
import { getCarbonForecast, recordedCarbon } from "../data/carbon";
import { getGridSnapshot } from "../data/elexon";
import { getSpainGrid, recordedSpain } from "../data/ree";
import type { GovernedMarket } from "../blox/market";
import type { EnsMarket } from "../ens/market";
import { OWNER_EVENTS, simulateDeviceDelivery } from "../sim/devices";
import { hederaRandom } from "../hedera/prng";
import { escrowContract } from "../hedera/flex-escrow";
import { getWeather, meanTemp } from "../data/weather";
import type { FlexEvent } from "../hcs/events";
import { logEvent } from "../hcs/logger";
import { readTopicEvents } from "../hcs/mirror";
import { flexBalance } from "../hedera/balances";
import { clientFor } from "../hedera/client";
import { mirrorBaseUrl, type MarketConfig } from "../hedera/config";
import { executeTransfer, fromUnits, holderFor, planLocks, toUnits } from "../hedera/escrow";
import { approveRelease, scheduleRelease } from "../hedera/schedule";
import { clearAuction, type Award, type Bid } from "./auction";
import { resolveRound, type Outcome } from "./resolve";
import { marketState } from "./state";

/**
 * One full market round on Hedera:
 * grid need (live grid data) -> load agents bid (Claude + guardrails) -> reverse auction ->
 * bonds (Agent Kit) and payments locked -> SIMULATED meter -> verify -> settle / penalty,
 * large releases held for human approval on a scheduled transfer. Every step goes to HCS.
 */

export interface RoundDeps {
  cfg: MarketConfig;
  ensParent: string; // e.g. "flexgrid.eth"
  /** Which grid the market serves. ES (default): Red Eléctrica prices, Barcelona weather. GB: carbon + Elexon, London. */
  region?: Region;
  /** Fallback seed for the SIMULATED meter, used only if the Hedera PRNG is off or unavailable. */
  seed: string;
  /** Draw the meter's randomness from a Hedera PRNG transaction after bids are locked (default on). */
  prng?: boolean;
  /** Owner events a visitor triggered for this round, by device label (simulated; see OWNER_EVENTS). */
  ownerEvents?: string[];
  thresholdUnits: bigint; // vault + approval above this (price + bond)
  vault?: string;
  approverKey?: PrivateKey; // only needed when autoApprove is on
  autoApprove?: boolean;
  llm: BidLLM | null;
  now?: Date;
  /** When the grid is clean right now, plan from the recorded (labelled) forecast instead of skipping. */
  forceNeed?: boolean;
  /** On-chain escrow (FlexEscrow contract on Hedera). When set, bonds and payments are held and released by the
   *  contract's rule instead of the escrow account; large releases wait in the contract for the approver. */
  escrowContractId?: string;
  /** ENS identity (Sepolia): who may bid, pruning, and each agent's self-reported status. Optional. */
  ens?: EnsMarket;
  /** Phase 2: the grid's governed payout account (Bloxchain, Sepolia) for delivery rewards. Optional. */
  blox?: GovernedMarket;
  say?: (line: string) => void;
}

export interface RoundSummary {
  round: string;
  need: NeedPlan | null;
  bids: { label: string; result: BidResult }[];
  award?: Award;
  outcomes: (Outcome & { schedule?: string; approved?: boolean; releaseTx?: string })[];
  dropped: { label: string; reason: string }[];
}

/** The settle / penalty event to log once an approved vault release has executed. */
export function releaseEventFromApproval(a: Extract<FlexEvent, { t: "approval" }>, tx: string): FlexEvent {
  const total = toUnits(a.amount);
  const price = toUnits(a.price ?? a.amount);
  const bond = fromUnits(total - price);
  const base = { v: 1 as const, round: a.round, agent: a.agent };
  return a.release === "penalty"
    ? { ...base, t: "penalty", bondForfeited: bond, refunded: fromUnits(price), tx, failures: a.failures ?? 0 }
    : { ...base, t: "settle", paid: fromUnits(price), bondReturned: bond, tx };
}

export async function runRound(d: RoundDeps): Promise<RoundSummary> {
  const now = d.now ?? new Date();
  const say = d.say ?? (() => {});
  const { cfg } = d;
  const mirror = mirrorBaseUrl(cfg.network);
  const ens = (label: string) => `${label}.${d.ensParent}`;
  const round = `r-${Math.floor(now.getTime() / 1000)}`;
  const op = clientFor(cfg.network, cfg.operator);
  const gridC = clientFor(cfg.network, cfg.grid);
  const escrowC = clientFor(cfg.network, cfg.escrow);
  const agentClients: Record<string, Client> = {};
  const ecMode = d.escrowContractId ? escrowContract(d.escrowContractId, escrowC, op, mirror) : undefined;
  const log = async (e: FlexEvent) => {
    await logEvent(op, cfg.topicId, e);
  };
  const summary: RoundSummary = { round, need: null, bids: [], outcomes: [], dropped: [] };
  /** Contract positions opened this round and not yet settled (agent label -> Hedera account). */
  const openPositions = new Map<string, string>();

  try {
    // 0. State from the public log.
    const state = marketState((await readTopicEvents(mirror, cfg.topicId)).map((e) => e.event));

    // 1. Grid agent plans the need from live grid data (Spain: REE prices; GB: carbon + Elexon).
    const need = await planForRegion(d.region ?? "ES", now, !!d.forceNeed);
    summary.need = need;
    if (!need) {
      say("No stressed hour in the next 24 h: no flexibility needed this round.");
      return summary;
    }
    const weather = await getWeather({ now, place: (d.region ?? "ES") === "GB" ? "london" : "barcelona" });
    const win = { start: need.window.start, end: need.window.end, outdoorC: meanTemp(weather.hours, need.window.start, need.window.end) };
    const hours = (win.end.getTime() - win.start.getTime()) / 3_600_000;
    await log({ v: 1, round, t: "need", agent: ens("grid"), kW: need.kW, start: win.start.toISOString(), end: win.end.toISOString(), cap: fromUnits(need.capUnits), signal: need.signal, why: need.why });
    say(`${round}: need ${need.kW} kW ${win.start.toISOString()}–${win.end.toISOString()}, cap ${fromUnits(need.capUnits)} FLEX (${need.signal}); outdoor ${win.outdoorC} °C (${weather.source})`);

    // 2. Load agents bid in parallel.
    // Who may bid: the fleet published in ENS (if configured and reachable), minus agents pruned in the HCS log.
    const listed = d.ens ? await d.ens.fleet().catch(() => null) : null;
    if (d.ens) say(listed ? `  ENS fleet (${d.ens.parent}): ${listed.join(", ")}` : `  ENS unreachable: inviting the configured fleet`);
    const invited = (label: string) => !listed || listed.includes(label);
    const fleet = FLEET.filter((dev) => cfg.agents[dev.label] && !state.pruned.has(ens(dev.label)) && invited(dev.label));
    for (const dev of FLEET) {
      if (state.pruned.has(ens(dev.label))) say(`  ${dev.label}: pruned earlier, not invited`);
      else if (!invited(dev.label)) say(`  ${dev.label}: not in the ENS fleet, not invited`);
    }
    summary.bids = await Promise.all(
      fleet.map(async (dev) => {
        const account = cfg.agents[dev.label].accountId.toString();
        const result = await decideBid(
          {
            round,
            ensName: ens(dev.label),
            device: dev,
            need: { kW: need.kW, capUnits: need.capUnits, pricePerKWh: need.pricePerKWh, start: win.start, end: win.end, signal: need.signal },
            feasibility: assessFeasibility(dev, win, now),
            hours,
            balanceUnits: await flexBalance(mirror, cfg.tokenId, account),
            recentClearingPerKWh: state.clearingPerKWh,
            history: (state.histories[ens(dev.label)] ?? []).slice(-3),
          },
          d.llm ?? undefined,
        );
        return { label: dev.label, result };
      }),
    );
    for (const { label, result } of summary.bids) {
      for (const e of result.events) await log(e);
      const rails = result.guardrails.map((g) => g.rule).join(", ");
      say(`  ${label.padEnd(9)} ${result.bid ? `${result.bid.kW} kW for ${fromUnits(result.bid.priceUnits)} FLEX` : "no bid"}  [${result.decidedBy}${result.llmError ? `: ${result.llmError}` : ""}]${rails ? `  guardrails: ${rails}` : ""}`);
    }

    // 3. Reverse auction.
    const bids: Bid[] = summary.bids.flatMap(({ label, result }) => (result.bid ? [{ ...result.bid, agent: label }] : []));
    const award = clearAuction({ kW: need.kW, capUnits: need.capUnits }, bids);
    summary.award = award;
    await log({ v: 1, round, t: "award", winners: award.winners.map((w) => ({ agent: ens(w.agent), kW: w.kW, price: fromUnits(w.priceUnits) })), coveredKW: award.coveredKW, total: fromUnits(award.totalUnits), status: award.status });
    say(`  award: ${award.status}, ${award.coveredKW} kW for ${fromUnits(award.totalUnits)} FLEX -> ${award.winners.map((w) => w.agent).join(", ") || "nobody"}`);

    // 4. Locks: the agent's own bond first (Agent Kit), then the grid's payment.
    const locked: Bid[] = [];
    for (const w of award.winners) {
      const signer = cfg.agents[w.agent];
      const parties = { grid: cfg.grid.accountId.toString(), escrow: cfg.escrow.accountId.toString(), agent: signer.accountId.toString(), vault: ecMode ? undefined : d.vault };
      const holder = holderFor(parties, w.priceUnits, d.thresholdUnits);
      const [payLock, bondLock] = planLocks(parties, round, w.priceUnits, holder);
      agentClients[w.agent] ??= clientFor(cfg.network, signer);
      const dev = FLEET.find((x) => x.label === w.agent)!;
      const maxBondUnits = toUnits(dev.economics.maxBond.toFixed(2));
      if (ecMode) {
        // The agent authorises the contract to take exactly its bond (Agent Kit, policy-checked); the contract
        // then pulls the bond from the agent and the payment from the grid in one call.
        const allow = await approveBond({
          agentClient: agentClients[w.agent],
          agentAccountId: parties.agent,
          tokenId: cfg.tokenId,
          contractId: ecMode.contractId,
          maxBondUnits,
          amountUnits: bondLock.units,
          memo: bondLock.memo,
          audit: { topicId: cfg.topicId, client: op },
        });
        if (!allow.ok) {
          summary.dropped.push({ label: w.agent, reason: allow.error ?? "bond allowance failed" });
          await log({ v: 1, round, t: "guardrail", agent: ens(w.agent), rule: "bond-lock-failed", from: fromUnits(bondLock.units), to: "dropped" });
          say(`  ${w.agent}: bond allowance failed (${allow.error}), dropped`);
          continue;
        }
        say(`  ${w.agent}: agent authorised the escrow contract to take its ${fromUnits(bondLock.units)} FLEX bond (Agent Kit)  ${allow.txId}`);
        let openTx: string;
        try {
          openTx = await ecMode.open(round, parties.agent, w.priceUnits, bondLock.units);
        } catch (e) {
          const why = e instanceof Error ? e.message.split("\n")[0] : String(e);
          summary.dropped.push({ label: w.agent, reason: why });
          await log({ v: 1, round, t: "guardrail", agent: ens(w.agent), rule: "escrow-open-failed", from: fromUnits(w.priceUnits + bondLock.units), to: "dropped" });
          say(`  ${w.agent}: escrow contract refused to open the position (${why}), dropped`);
          continue;
        }
        await log({ v: 1, round, t: "escrow", agent: ens(w.agent), kind: "bond-lock", amount: fromUnits(bondLock.units), tx: openTx });
        await log({ v: 1, round, t: "escrow", agent: ens(w.agent), kind: "payment-lock", amount: fromUnits(w.priceUnits), tx: openTx });
        say(`  ${w.agent}: escrow contract ${ecMode.contractId} pulled the bond from the agent and ${fromUnits(w.priceUnits)} FLEX payment from the grid  ${openTx}`);
        openPositions.set(w.agent, parties.agent);
        locked.push(w);
        continue;
      }
      const bond = await lockBond({
        agentClient: agentClients[w.agent],
        agentAccountId: parties.agent,
        tokenId: cfg.tokenId,
        escrowAccountId: holder,
        maxBondUnits,
        amountUnits: bondLock.units,
        memo: bondLock.memo,
        audit: { topicId: cfg.topicId, client: op },
      });
      if (!bond.ok) {
        summary.dropped.push({ label: w.agent, reason: bond.error ?? "bond failed" });
        await log({ v: 1, round, t: "guardrail", agent: ens(w.agent), rule: "bond-lock-failed", from: fromUnits(bondLock.units), to: "dropped" });
        say(`  ${w.agent}: bond failed (${bond.error}), dropped`);
        continue;
      }
      await log({ v: 1, round, t: "escrow", agent: ens(w.agent), kind: "bond-lock", amount: fromUnits(bondLock.units), tx: bond.txId! });
      const payTx = await executeTransfer(gridC, cfg.tokenId, payLock);
      await log({ v: 1, round, t: "escrow", agent: ens(w.agent), kind: "payment-lock", amount: fromUnits(payLock.units), tx: payTx });
      say(`  ${w.agent}: agent locked its bond ${fromUnits(bondLock.units)} FLEX via the Agent Kit  ${bond.txId}`);
      say(`  ${w.agent}: grid locked the payment ${fromUnits(w.priceUnits)} FLEX in ${holder === d.vault ? "the VAULT (needs approval)" : "escrow"}  ${payTx}`);
      locked.push(w);
    }

    // 5. SIMULATED meter -> verify -> release.
    // The meter's randomness is drawn now, after bids and locks, from the Hedera network, so no agent (and not
    // the operator) could know it in advance. It is logged with its transaction so anyone can replay the meter.
    const events = (d.ownerEvents ?? []).filter((l, i, a) => OWNER_EVENTS[l] && a.indexOf(l) === i);
    let seed = d.seed;
    if (locked.length) {
      let seedEv: FlexEvent = { v: 1, round, t: "seed", source: "configured", value: d.seed, ...(events.length ? { events } : {}) };
      if (d.prng !== false) {
        try {
          const r = await hederaRandom(op);
          seed = String(r.value);
          seedEv = { ...seedEv, source: "hedera-prng", value: seed, tx: r.tx };
          say(`  meter randomness: Hedera PRNG drew ${seed}  ${r.tx}`);
        } catch (e) {
          say(`  Hedera PRNG unavailable (${e instanceof Error ? e.message.split("\n")[0] : e}); using the configured seed`);
        }
      }
      await log(seedEv);
      for (const l of events) say(`  visitor event: ${OWNER_EVENTS[l].button}${locked.some((w) => w.agent === l) ? "" : ` (no effect: ${l} is not delivering this round)`}`);
    }
    const outcomes = resolveRound(
      {
        round,
        seed,
        hours,
        grid: cfg.grid.accountId.toString(),
        escrow: cfg.escrow.accountId.toString(),
        vault: ecMode ? undefined : d.vault,
        accounts: Object.fromEntries(locked.map((w) => [w.agent, cfg.agents[w.agent].accountId.toString()])),
        ensName: ens,
        histories: Object.fromEntries(locked.map((w) => [w.agent, state.histories[ens(w.agent)] ?? []])),
        approvalThresholdUnits: d.thresholdUnits,
        meter: (a) => simulateDeviceDelivery({ seed: a.seed, round: a.round, device: FLEET.find((x) => x.label === a.agent)!, window: win, committedKW: a.committedKW, now, ownerEvent: events.includes(a.agent) }),
      },
      { ...award, winners: locked },
    );

    for (const o of outcomes) {
      const v = o.verification;
      const verdict = `${v.deliveredKWh}/${v.committedKWh} kWh (simulated: ${o.reading.cause ?? "profile"}) -> ${v.ok ? "verified" : "FAILED"}`;
      if (ecMode) {
        const ec = ecMode;
        const account = cfg.agents[o.agent].accountId.toString();
        const s = await ec.settle(round, account, v.committedKWh, v.deliveredKWh);
        openPositions.delete(o.agent);
        if (s.verified !== v.ok) say(`  ${o.agent}: WARNING the contract's verdict (${s.verified}) differs from the off-chain check (${v.ok})`);
        if (o.transfer.units <= d.thresholdUnits) {
          for (const e of o.events(s.tx)) await log(e);
          summary.outcomes.push({ ...o, releaseTx: s.tx });
          say(`  ${o.agent}: ${verdict}; contract ${v.ok ? "paid the agent" : "forfeited the bond to the grid"}: ${o.transfer.kind} ${fromUnits(o.transfer.units)} FLEX  ${s.tx}${o.standing.prune ? "  PRUNED" : ""}`);
          continue;
        }
        const evs = o.events(s.tx);
        for (const e of evs) if (e.t === "reading" || e.t === "verify") await log(e);
        const approval: Extract<FlexEvent, { t: "approval" }> = {
          v: 1, round, t: "approval", agent: ens(o.agent), amount: fromUnits(o.transfer.units), state: "required", contract: ec.contractId,
          release: o.transfer.kind === "penalty" ? "penalty" : "settle", price: fromUnits(o.priceUnits), failures: o.standing.failuresInWindow,
        };
        await log(approval);
        for (const e of evs) if (e.t === "prune") await log(e);
        say(`  ${o.agent}: ${verdict}; ${o.transfer.kind} ${fromUnits(o.transfer.units)} FLEX held in the contract until the approver signs  ${s.tx}${o.standing.prune ? "  PRUNED" : ""}`);
        const entry: RoundSummary["outcomes"][number] = { ...o };
        if (d.autoApprove) {
          const res = await approvePending(d, approval, escrowC, op);
          entry.approved = res.ok;
          entry.releaseTx = res.tx;
          say(`  ${o.agent}: approved -> ${res.ok ? `released ${res.tx}` : `not released (${res.error})`}`);
        }
        summary.outcomes.push(entry);
        continue;
      }
      if (!o.needsApproval) {
        const tx = await executeTransfer(escrowC, cfg.tokenId, o.transfer);
        for (const e of o.events(tx)) await log(e);
        summary.outcomes.push({ ...o, releaseTx: tx });
        say(`  ${o.agent}: ${verdict}; ${o.transfer.kind} ${fromUnits(o.transfer.units)} FLEX  ${tx}${o.standing.prune ? "  PRUNED" : ""}`);
        continue;
      }
      // Vault release: facts now, money after the approver signs.
      const pending = await scheduleRelease(escrowC, cfg.tokenId, o.transfer, cfg.escrow.key, now);
      const evs = o.events(pending.scheduledTxId);
      for (const e of evs) if (e.t === "reading" || e.t === "verify") await log(e);
      const approval: Extract<FlexEvent, { t: "approval" }> = {
        v: 1,
        round,
        t: "approval",
        agent: ens(o.agent),
        amount: fromUnits(o.transfer.units),
        state: "required",
        schedule: pending.scheduleId,
        release: o.transfer.kind === "penalty" ? "penalty" : "settle",
        price: fromUnits(o.priceUnits),
        failures: o.standing.failuresInWindow,
      };
      await log(approval);
      for (const e of evs) if (e.t === "prune") await log(e);
      say(`  ${o.agent}: ${verdict}; ${o.transfer.kind} ${fromUnits(o.transfer.units)} FLEX waits for approval, schedule ${pending.scheduleId}${o.standing.prune ? "  PRUNED" : ""}`);
      const entry: RoundSummary["outcomes"][number] = { ...o, schedule: pending.scheduleId };
      if (d.autoApprove && d.approverKey) {
        const res = await approvePending(d, approval, escrowC, op);
        entry.approved = res.ok;
        entry.releaseTx = res.tx;
        say(`  ${o.agent}: approved -> ${res.ok ? `executed ${res.tx}` : `not executed (${res.error})`}`);
      }
      summary.outcomes.push(entry);
    }

    // 6. ENS: pruned agents lose their subname; the others publish their own delivery record.
    if (d.ens) {
      const ensFail = (o: (typeof outcomes)[number], e: unknown) =>
        say(`  ENS: ${o.agent} update failed (${e instanceof Error ? e.message.split("\n")[0] : e}); the HCS log still has the outcome`);
      // Status writes are signed by each agent's own key, so they can run in parallel.
      const statusJobs = outcomes
        .filter((o) => !o.standing.prune)
        .map(async (o) => {
          const history = [...(state.histories[ens(o.agent)] ?? []), o.verification.ok];
          try {
            const tx = await d.ens!.reportStatus(o.agent, history);
            if (tx) say(`  ENS: ${o.agent} agent wrote its own status to ${ens(o.agent)} (${tx})`);
          } catch (e) {
            ensFail(o, e);
          }
        });
      // Prunes are signed by the operator and each rewrites the fleet record: one at a time.
      for (const o of outcomes.filter((o) => o.standing.prune)) {
        try {
          const tx = await d.ens.prune(o.agent);
          say(`  ENS: ${ens(o.agent)} unregistered${tx ? ` (${tx})` : ""} and removed from the fleet`);
        } catch (e) {
          ensFail(o, e);
        }
      }
      await Promise.all(statusJobs);
    }

    // 7. Governed rewards (Bloxchain, Sepolia): newly pruned agents leave the account's allowlist; the grid
    //    agent requests a reward for each verified delivery, which waits for a human approval signature.
    if (d.blox) {
      try {
        const account = await d.blox.account();
        const newlyPruned = outcomes.filter((o) => o.standing.prune).map((o) => o.agent);
        if (newlyPruned.length) {
          const keep = FLEET.map((x) => x.label).filter((l) => !newlyPruned.includes(l) && !state.pruned.has(ens(l)));
          const r = await d.blox.allowOnly(keep);
          if (r.removed.length) say(`  Bloxchain: ${r.removed.join(", ")} removed from the payout allowlist (${r.tx})`);
        }
        for (const o of outcomes.filter((x) => x.verification.ok && !x.standing.prune)) {
          const wei = d.blox.rewardWei(o.verification.deliveredKWh);
          const r = await d.blox.request(o.agent, wei, round);
          if (!r.ok) {
            await log({ v: 1, round, t: "reward", agent: ens(o.agent), state: "rejected", wei: wei.toString(), account, reason: r.reason.slice(0, 200) });
            say(`  Bloxchain: reward to ${o.agent} rejected by the contract (${r.reason})`);
            continue;
          }
          await log({ v: 1, round, t: "reward", agent: ens(o.agent), state: "requested", wei: wei.toString(), account, bloxTx: r.bloxTx, tx: r.tx });
          say(`  Bloxchain: grid agent requested a ${formatWei(wei)} ETH reward for ${o.agent} (Bloxchain tx ${r.bloxTx}); waits for approval  ${r.tx}`);
          if (d.autoApprove) {
            const tx = await d.blox.approve(r.bloxTx);
            await log({ v: 1, round, t: "reward", agent: ens(o.agent), state: "approved", wei: wei.toString(), account, bloxTx: r.bloxTx, tx });
            say(`  Bloxchain: reward to ${o.agent} approved and paid (${tx})`);
          }
        }
      } catch (e) {
        say(`  Bloxchain: reward step failed (${e instanceof Error ? e.message.split("\n")[0] : e}); Hedera settlement is unaffected`);
      }
    }
    return summary;
  } catch (e) {
    // A round that breaks after opening contract positions unwinds them: bond back to the agent, payment back to the grid.
    if (ecMode) {
      for (const [label, account] of openPositions) {
        try {
          const tx = await ecMode.cancel(round, account);
          await log({ v: 1, round, t: "guardrail", agent: ens(label), rule: "round-aborted-position-cancelled", from: "open", to: "cancelled" }).catch(() => {});
          say(`  ${label}: round stopped early; the escrow contract returned the bond and the payment  ${tx}`);
        } catch (c) {
          say(`  ${label}: could not cancel the open position (${c instanceof Error ? c.message.split("\n")[0] : c})`);
        }
      }
    }
    throw e;
  } finally {
    for (const c of [op, gridC, escrowC, ...Object.values(agentClients)]) c.close();
  }
}

/** Approver signs a pending vault release; on execution logs approval + settle/penalty. */
export async function approvePending(
  d: Pick<RoundDeps, "cfg" | "approverKey">,
  approval: Extract<FlexEvent, { t: "approval" }>,
  client?: Client,
  logClient?: Client,
): Promise<{ ok: boolean; tx?: string; error?: string }> {
  const c = client ?? clientFor(d.cfg.network, d.cfg.escrow);
  const lc = logClient ?? clientFor(d.cfg.network, d.cfg.operator);
  try {
    if (approval.contract) {
      // Escrow-contract mode: the approver (the market operator's account) calls approve() on the contract.
      const label = approval.agent.split(".")[0];
      const agent = d.cfg.agents[label];
      if (!agent) return { ok: false, error: `unknown agent ${approval.agent}` };
      const tx = await escrowContract(approval.contract, c, lc, mirrorBaseUrl(d.cfg.network)).approve(approval.round, agent.accountId.toString());
      await logEvent(lc, d.cfg.topicId, { ...approval, state: "approved" });
      await logEvent(lc, d.cfg.topicId, releaseEventFromApproval(approval, tx));
      return { ok: true, tx };
    }
    if (!d.approverKey || !approval.schedule) return { ok: false, error: "no approver key or schedule" };
    const res = await approveRelease(c, approval.schedule, d.approverKey);
    if (!res.executed || res.innerStatus !== "SUCCESS" || !res.scheduledTxId) return { ok: false, error: `executed ${res.executed}, status ${res.innerStatus}` };
    await logEvent(lc, d.cfg.topicId, { ...approval, state: "approved" });
    await logEvent(lc, d.cfg.topicId, releaseEventFromApproval(approval, res.scheduledTxId));
    return { ok: true, tx: res.scheduledTxId };
  } finally {
    if (!client) c.close();
    if (!logClient) lc.close();
  }
}

const formatWei = (wei: bigint) => (Number(wei) / 1e18).toFixed(6);

export type Region = "ES" | "GB";

/** The grid agent's plan for the region; with force, falls back to the recorded (labelled) day. */
async function planForRegion(region: Region, now: Date, force: boolean): Promise<NeedPlan | null> {
  if (region === "GB") {
    const [carbon, grid] = await Promise.all([getCarbonForecast({ now }), getGridSnapshot({ now })]);
    return planNeed(carbon, now, undefined, grid) ?? (force ? planNeed({ source: "recorded", periods: recordedCarbon(now) }, now, undefined, grid) : null);
  }
  const grid = await getSpainGrid({ now });
  return planNeedSpain(grid, now) ?? (force ? planNeedSpain(recordedSpain(now), now) : null);
}
