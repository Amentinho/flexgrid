/** Read the FlexEscrow contract. Everything here comes from contract storage, not from events. */
import type { rpc } from "@stellar/stellar-sdk";
import { read, sc } from "./chain";

export interface Winner {
  account: string;
  pricePerKWh: bigint;
  committedWh: bigint;
  savedWh: bigint;
  paid: bigint;
  delivered: boolean;
}

export interface Round {
  id: bigint;
  token: string;
  deposit: bigint;
  openedAt: bigint;
  deadline: bigint;
  state: "Open" | "Settled" | "Refunded";
  replay: boolean;
  winners: Winner[];
}

/** One of an account's last payouts. */
export interface Receipt {
  round: bigint;
  at: bigint;
  replay: boolean;
  savedWh: bigint;
  committedWh: bigint;
  pricePerKWh: bigint;
  paid: bigint;
  delivered: boolean;
  normalWh: bigint;
  usedWh: bigint;
  /** The meter signature the contract checked before paying. */
  signature: Buffer;
}

export interface Account {
  device: string;
  /** Public key of the device's meter. */
  meter: Buffer;
  earned: bigint;
  /** Newest first. */
  receipts: Receipt[];
}

export interface Stats {
  day: bigint;
  today: number;
  lastOpenedAt: bigint;
}

const STATES = ["Open", "Settled", "Refunded"] as const;

interface RawAmounts {
  saved_wh: bigint;
  committed_wh: bigint;
  price_per_kwh: bigint;
  paid: bigint;
  delivered: boolean;
}

export interface RawRound {
  id: bigint;
  token: string;
  deposit: bigint;
  opened_at: bigint;
  deadline: bigint;
  state: number;
  replay: boolean;
  count: number;
  winners: (RawAmounts & { account: string })[];
}

export interface RawAccount {
  device: string;
  earned: bigint;
  meter: Uint8Array;
  receipts: (RawAmounts & { round: bigint; at: bigint; replay: boolean; normal_wh: bigint; used_wh: bigint; signature: Uint8Array })[];
}

const amounts = (x: RawAmounts) => ({ savedWh: x.saved_wh, committedWh: x.committed_wh, pricePerKWh: x.price_per_kwh, paid: x.paid, delivered: x.delivered });

/** The contract pads winners and receipts to a fixed size; the padding is dropped here. */
export function parseRound(r: RawRound): Round {
  return {
    id: r.id,
    token: r.token,
    deposit: r.deposit,
    openedAt: r.opened_at,
    deadline: r.deadline,
    state: STATES[r.state],
    replay: r.replay,
    winners: r.winners.slice(0, r.count).map((w) => ({ account: w.account, ...amounts(w) })),
  };
}

export function parseAccount(a: RawAccount): Account {
  return {
    device: a.device,
    meter: Buffer.from(a.meter),
    earned: a.earned,
    receipts: a.receipts
      .filter((x) => x.round > 0n)
      .map((x) => ({ round: x.round, at: x.at, replay: x.replay, normalWh: x.normal_wh, usedWh: x.used_wh, signature: Buffer.from(x.signature), ...amounts(x) }))
      .sort((x, y) => Number(y.round - x.round)),
  };
}

export function escrowReader(s: rpc.Server, source: string, contractId: string) {
  const get = (fn: string, args: Parameters<typeof read>[4] = []) => read(s, source, contractId, fn, args);
  return {
    /** Every round the contract still holds, newest first. */
    rounds: async () => ((await get("rounds")) as RawRound[]).map(parseRound),
    account: async (address: string) => {
      const a = (await get("account", [sc.address(address)])) as RawAccount | undefined;
      return a ? parseAccount(a) : null;
    },
    stats: async (): Promise<Stats> => {
      const x = (await get("stats")) as { day: bigint; today: number; last_opened_at: bigint };
      return { day: x.day, today: x.today, lastOpenedAt: x.last_opened_at };
    },
  };
}
