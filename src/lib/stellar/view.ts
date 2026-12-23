/** What the Stellar screens show, read from contract storage and token balances. Amounts are strings. */
import { StrKey } from "@stellar/stellar-sdk";
import { read, sc, server } from "./chain";
import type { StellarPublic } from "./config";
import { escrowReader, type Receipt, type Round, type Winner } from "./escrow";
import { formatToken } from "./money";

export const isWallet = (x: unknown): x is string => typeof x === "string" && StrKey.isValidContract(x);

export interface RoundRow {
  id: string;
  at: string;
  replay: boolean;
  state: Round["state"];
  winners: { account: string; who: string; savedKWh: number; committedKWh: number; pricePerKWh: string; paid: string; unpaid: boolean }[];
}

export interface StellarView {
  contractId: string;
  tokenCode: string;
  /** False for a copy without keys. */
  canRun: boolean;
  rounds: RoundRow[];
  home?: { wallet: string; device: string | null; balance: string; earned: string; history: RoundRow[] };
}

const iso = (unixS: bigint) => new Date(Number(unixS) * 1000).toISOString();

const winnerRow = (account: string, who: string, w: Omit<Winner, "account">) => ({
  account,
  who,
  savedKWh: Number(w.savedWh) / 1000,
  committedKWh: Number(w.committedWh) / 1000,
  pricePerKWh: formatToken(w.pricePerKWh, 3),
  paid: formatToken(w.paid, 4),
  unpaid: w.paid > 0n && !w.delivered,
});

export function roundRow(r: Round, name: (account: string) => string): RoundRow {
  return { id: String(r.id), at: iso(r.openedAt), replay: r.replay, state: r.state, winners: r.winners.map((w) => winnerRow(w.account, name(w.account), w)) };
}

const receiptRow =
  (account: string) =>
  (x: Receipt): RoundRow => ({ id: String(x.round), at: iso(x.at), replay: x.replay, state: "Settled", winners: [winnerRow(account, "your home", x)] });

export async function stellarView(cfg: StellarPublic, wallet?: string): Promise<StellarView> {
  const s = server(cfg.rpcUrl);
  const source = cfg.operator;
  const escrow = escrowReader(s, source, cfg.contractId);
  const agents = Object.fromEntries(Object.entries(cfg.agents).map(([label, a]) => [a, label]));
  const name = (a: string) => (a === wallet ? "your home" : (agents[a] ?? "a household wallet"));

  const view: StellarView = { contractId: cfg.contractId, tokenCode: cfg.tokenCode, canRun: cfg.canRun, rounds: (await escrow.rounds()).slice(0, 6).map((r) => roundRow(r, name)) };
  if (wallet) {
    const [account, balance] = await Promise.all([escrow.account(wallet), read(s, source, cfg.tokenId, "balance", [sc.address(wallet)]) as Promise<bigint>]);
    view.home = {
      wallet,
      device: account?.device ?? null,
      balance: formatToken(balance, 4),
      earned: formatToken(account?.earned ?? 0n, 4),
      history: (account?.receipts ?? []).map(receiptRow(wallet)),
    };
  }
  return view;
}
