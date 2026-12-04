import { fromUnits, holderFor, needsApproval, planSettlement, type Transfer } from "../hedera/escrow";
import type { FlexEvent } from "../hcs/events";
import { simulateDelivery, type MeterReading } from "../sim/meter";
import type { Award } from "./auction";
import { standing, verifyDelivery, type History, type Standing, type Verification } from "./verify";

/**
 * Turn an award into per-winner outcomes, without touching the network:
 * simulated reading -> verification -> escrow release plan -> new standing (prune?).
 * The caller executes `transfer`, then logs `events(txId)` to HCS.
 */

export interface RoundContext {
  round: string;
  seed: string | number;
  hours: number;
  grid: string; // Hedera account ids
  escrow: string;
  vault?: string; // 2-of-2 payout vault; large rounds settle from here via a scheduled transfer
  accounts: Record<string, string>; // agent label -> Hedera account id
  ensName: (agent: string) => string;
  histories: Record<string, History>; // agent label -> past outcomes, oldest first
  approvalThresholdUnits: bigint;
  /** SIMULATED meter; defaults to the simple profile meter. */
  meter?: (a: { seed: string | number; round: string; agent: string; committedKW: number; hours: number }) => MeterReading;
}

export interface Outcome {
  agent: string;
  committedKW: number;
  priceUnits: bigint;
  reading: MeterReading;
  verification: Verification;
  transfer: Transfer;
  needsApproval: boolean;
  history: History; // including this round
  standing: Standing;
  /** HCS events for this outcome; the release tx id is known only after execution. */
  events: (releaseTxId: string) => FlexEvent[];
}

export function resolveRound(ctx: RoundContext, award: Award): Outcome[] {
  return award.winners.map((w) => {
    const account = ctx.accounts[w.agent];
    if (!account) throw new Error(`no Hedera account for ${w.agent}`);

    const reading = (ctx.meter ?? simulateDelivery)({ seed: ctx.seed, round: ctx.round, agent: w.agent, committedKW: w.kW, hours: ctx.hours });
    const verification = verifyDelivery(w.kW, ctx.hours, reading);
    const parties = { grid: ctx.grid, escrow: ctx.escrow, agent: account, vault: ctx.vault };
    const holder = holderFor(parties, w.priceUnits, ctx.approvalThresholdUnits);
    const transfer = planSettlement(parties, ctx.round, w.priceUnits, verification.ok, holder);
    const history = [...(ctx.histories[w.agent] ?? []), verification.ok];
    const st = standing(history);
    const bondUnits = transfer.units - w.priceUnits;
    const ens = ctx.ensName(w.agent);
    const base = { v: 1 as const, round: ctx.round, agent: ens };

    return {
      agent: w.agent,
      committedKW: w.kW,
      priceUnits: w.priceUnits,
      reading,
      verification,
      transfer,
      needsApproval: needsApproval(transfer, ctx.approvalThresholdUnits, ctx.vault),
      history,
      standing: st,
      events: (tx: string): FlexEvent[] => {
        const out: FlexEvent[] = [
          { ...base, t: "reading", source: reading.source, beforeKWh: reading.beforeKWh, afterKWh: reading.afterKWh, ...(reading.cause ? { cause: reading.cause.slice(0, 160) } : {}) },
          { ...base, t: "verify", committedKWh: verification.committedKWh, deliveredKWh: verification.deliveredKWh, ok: verification.ok },
          verification.ok
            ? { ...base, t: "settle", paid: fromUnits(w.priceUnits), bondReturned: fromUnits(bondUnits), tx }
            : { ...base, t: "penalty", bondForfeited: fromUnits(bondUnits), refunded: fromUnits(w.priceUnits), tx, failures: st.failuresInWindow },
        ];
        if (st.prune) out.push({ ...base, t: "prune", failures: st.failuresInWindow });
        return out;
      },
    };
  });
}
