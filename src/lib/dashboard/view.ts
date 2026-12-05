import type { FlexEvent } from "../hcs/events";
import type { LoggedEvent } from "../hcs/mirror";

/**
 * Pure: turns the public HCS log into what the dashboard shows. No keys, no database:
 * anyone with the topic id can rebuild exactly this view.
 */

type Ev<T extends FlexEvent["t"]> = Extract<FlexEvent, { t: T }>;

export interface AgentOutcome {
  agent: string; // ENS name
  kW: number;
  price: string;
  escrow: Ev<"escrow">[];
  reading?: Ev<"reading">;
  verify?: Ev<"verify">;
  settle?: Ev<"settle">;
  penalty?: Ev<"penalty">;
  approvals: Ev<"approval">[];
  pruned?: Ev<"prune">;
  /** Governed-account reward (phase 2, Sepolia): requested, then approved, or rejected by the contract. */
  rewards: Ev<"reward">[];
}

export interface RoundView {
  round: string;
  /** Consensus time of the first event of the round (ISO). */
  at: string;
  firstSeq: number;
  need?: Ev<"need">;
  bids: (Ev<"bid"> & { guardrails: Ev<"guardrail">[] })[];
  award?: Ev<"award">;
  outcomes: AgentOutcome[];
  /** Where the simulated meter's randomness came from, and any visitor-triggered owner events. */
  seed?: Ev<"seed">;
  /** Short status for the list. */
  status: "bidding" | "unfilled" | "delivering" | "settled" | "awaiting approval";
}

/** Events that belong to a market round (not readmits or guard tests run by the operator). */
export const isRoundEvent = (e: FlexEvent) => e.t !== "readmit" && !e.round.startsWith("guard-test-");

export const consensusToIso = (ts: string) => new Date(Number(ts.split(".")[0]) * 1000).toISOString();

export function buildRounds(log: LoggedEvent[], limit = 12): RoundView[] {
  const byRound = new Map<string, RoundView>();
  const get = (e: LoggedEvent) => {
    let r = byRound.get(e.event.round);
    if (!r) {
      r = { round: e.event.round, at: consensusToIso(e.consensusTimestamp), firstSeq: e.seq, bids: [], outcomes: [], status: "bidding" };
      byRound.set(e.event.round, r);
    }
    return r;
  };
  const outcome = (r: RoundView, agent: string) => {
    let o = r.outcomes.find((x) => x.agent === agent);
    if (!o) {
      o = { agent, kW: 0, price: "0.00", escrow: [], approvals: [], rewards: [] };
      r.outcomes.push(o);
    }
    return o;
  };

  for (const le of log) {
    const e = le.event;
    if (!isRoundEvent(e)) continue; // operator actions between rounds (readmit, guard tests) are not rounds
    const r = get(le);
    switch (e.t) {
      case "need":
        r.need = e;
        break;
      case "bid":
        r.bids.push({ ...e, guardrails: [] });
        break;
      case "guardrail": {
        const b = [...r.bids].reverse().find((x) => x.agent === e.agent);
        if (b) b.guardrails.push(e);
        break;
      }
      case "award":
        r.award = e;
        for (const w of e.winners) Object.assign(outcome(r, w.agent), { kW: w.kW, price: w.price });
        break;
      case "escrow":
        outcome(r, e.agent).escrow.push(e);
        break;
      case "seed":
        r.seed = e;
        break;
      case "reading":
        outcome(r, e.agent).reading = e;
        break;
      case "verify":
        outcome(r, e.agent).verify = e;
        break;
      case "settle":
        outcome(r, e.agent).settle = e;
        break;
      case "penalty":
        outcome(r, e.agent).penalty = e;
        break;
      case "approval":
        outcome(r, e.agent).approvals.push(e);
        break;
      case "prune":
        outcome(r, e.agent).pruned = e;
        break;
      case "reward":
        outcome(r, e.agent).rewards.push(e);
        break;
    }
  }

  for (const r of byRound.values()) r.status = roundStatus(r);
  return [...byRound.values()].sort((a, b) => b.firstSeq - a.firstSeq).slice(0, limit);
}

function roundStatus(r: RoundView): RoundView["status"] {
  if (!r.award) return "bidding";
  if (r.award.status === "unfilled" || r.award.winners.length === 0) return "unfilled";
  const winners = r.outcomes.filter((o) => r.award!.winners.some((w) => w.agent === o.agent));
  const waiting = winners.some((o) => o.approvals.some((a) => a.state === "required") && !o.approvals.some((a) => a.state === "approved"));
  if (waiting) return "awaiting approval";
  if (winners.every((o) => o.settle || o.penalty)) return "settled";
  return "delivering";
}

/** Totals across the whole log, for the header. */
export function marketTotals(log: LoggedEvent[]) {
  let rounds = new Set<string>();
  let paid = 0;
  let forfeited = 0;
  let kWhVerified = 0;
  let delivered = 0;
  let failed = 0;
  for (const { event: e } of log) {
    if (isRoundEvent(e)) rounds.add(e.round);
    if (e.t === "settle") paid += Number(e.paid);
    if (e.t === "penalty") forfeited += Number(e.bondForfeited);
    if (e.t === "verify") {
      if (e.ok) {
        delivered++;
        kWhVerified += e.deliveredKWh;
      } else failed++;
    }
  }
  return { rounds: rounds.size, paid: round2(paid), forfeited: round2(forfeited), kWhVerified: Math.round(kWhVerified * 10) / 10, delivered, failed };
}

const round2 = (x: number) => Math.round(x * 100) / 100;
