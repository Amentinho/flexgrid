/** Read the FlexEscrow contract. Everything here comes from contract storage, not from events. */
import type { rpc } from "@stellar/stellar-sdk";
import { read, sc } from "./chain";
import { payout } from "./money";

export interface Winner {
  account: string;
  pricePerKWh: bigint;
  committedWh: bigint;
  savedWh: bigint;
  unpaid: bigint;
}

export interface Round {
  id: bigint;
  token: string;
  deposit: bigint;
  deadline: bigint;
  state: "Open" | "Settled" | "Refunded";
  winners: Winner[];
}

export const paidTo = (w: Winner) => payout(w.pricePerKWh, w.savedWh, w.committedWh);

interface RawRound {
  token: string;
  deposit: bigint;
  deadline: bigint;
  state: string[] | string;
  winners: { account: string; price_per_kwh: bigint; committed_wh: bigint; saved_wh: bigint; unpaid: bigint }[];
}

export function parseRound(id: bigint, r: RawRound): Round {
  return {
    id,
    token: r.token,
    deposit: r.deposit,
    deadline: r.deadline,
    state: (Array.isArray(r.state) ? r.state[0] : r.state) as Round["state"],
    winners: r.winners.map((w) => ({ account: w.account, pricePerKWh: w.price_per_kwh, committedWh: w.committed_wh, savedWh: w.saved_wh, unpaid: w.unpaid })),
  };
}

export function escrowReader(s: rpc.Server, source: string, contractId: string) {
  const get = (fn: string, args: Parameters<typeof read>[4] = []) => read(s, source, contractId, fn, args);
  return {
    round: async (id: bigint) => parseRound(id, (await get("get_round", [sc.u64(id)])) as RawRound),
    recent: async () => (await get("recent_rounds")) as bigint[],
    history: async (account: string) => (await get("history", [sc.address(account)])) as bigint[],
    homeDevice: async (home: string) => ((await get("home_device", [sc.address(home)])) as string | undefined) ?? null,
  };
}
