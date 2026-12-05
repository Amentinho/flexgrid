import type { FlexEvent } from "../hcs/events";
import type { History } from "./verify";

/**
 * The market keeps no database: everything the next round needs is rebuilt from the
 * public HCS log, so anyone reading the topic can reproduce it.
 */

export interface MarketState {
  /** Delivery record per ENS name, oldest first (from `verify` events). */
  histories: Record<string, History>;
  /** ENS names removed from the fleet (from `prune` events). */
  pruned: Set<string>;
  /** Clearing prices in FLEX/kWh for recent awarded rounds, oldest first. */
  clearingPerKWh: number[];
  /** Vault releases still waiting for the approver. */
  pendingApprovals: Extract<FlexEvent, { t: "approval" }>[];
  /** Governed-account rewards requested but not yet approved (phase 2, Sepolia). */
  pendingRewards: Extract<FlexEvent, { t: "reward" }>[];
}

export function marketState(events: FlexEvent[], recent = 5): MarketState {
  const histories: Record<string, History> = {};
  const pruned = new Set<string>();
  const hoursByRound = new Map<string, number>();
  const clearing: number[] = [];
  const pending = new Map<string, Extract<FlexEvent, { t: "approval" }>>();
  const rewards = new Map<string, Extract<FlexEvent, { t: "reward" }>>();

  for (const e of events) {
    switch (e.t) {
      case "need":
        hoursByRound.set(e.round, (Date.parse(e.end) - Date.parse(e.start)) / 3_600_000);
        break;
      case "award": {
        const kWh = e.winners.reduce((s, w) => s + w.kW, 0) * (hoursByRound.get(e.round) ?? 1);
        if (kWh > 0) clearing.push(Math.round((Number(e.total) / kWh) * 100) / 100);
        break;
      }
      case "verify":
        (histories[e.agent] ??= []).push(e.ok);
        break;
      case "prune":
        pruned.add(e.agent);
        break;
      case "reward": {
        if (!e.bloxTx) break;
        const key = `${e.account.toLowerCase()}:${e.bloxTx}`;
        if (e.state === "requested") rewards.set(key, e);
        else rewards.delete(key);
        break;
      }
      case "readmit":
        // A fresh start: the old outcomes stay on the log but no longer count towards pruning.
        pruned.delete(e.agent);
        histories[e.agent] = [];
        break;
      case "approval": {
        // A pending release is a vault schedule, or a position held in the escrow contract.
        const key = e.schedule ?? (e.contract ? `${e.contract}|${e.round}|${e.agent}` : undefined);
        if (!key) break;
        if (e.state === "required") pending.set(key, e);
        else pending.delete(key);
        break;
      }
    }
  }
  return { histories, pruned, clearingPerKWh: clearing.slice(-recent), pendingApprovals: [...pending.values()], pendingRewards: [...rewards.values()] };
}
