/** What the Stellar screens show, read from contract storage and token balances. Amounts are strings. */
import { StrKey, Keypair } from "@stellar/stellar-sdk";
import { read, sc, server } from "./chain";
import type { StellarConfig } from "./config";
import { escrowReader, paidTo, type Round } from "./escrow";
import { isReplay, openedAt } from "./limits";
import { formatToken } from "./money";

export const isWallet = (x: unknown): x is string => typeof x === "string" && StrKey.isValidContract(x);

export interface RoundRow {
  id: string;
  at: string;
  replay: boolean;
  state: Round["state"];
  winners: { who: string; savedKWh: number; committedKWh: number; pricePerKWh: string; paid: string; unpaid: boolean }[];
}

export interface StellarView {
  contractId: string;
  tokenCode: string;
  rounds: RoundRow[];
  home?: { wallet: string; device: string | null; balance: string; earned: string; history: RoundRow[] };
}

export function roundRow(r: Round, name: (account: string) => string): RoundRow {
  return {
    id: String(r.id),
    at: new Date(openedAt(r.id) * 1000).toISOString(),
    replay: isReplay(r.id),
    state: r.state,
    winners: r.winners.map((w) => ({
      who: name(w.account),
      savedKWh: Number(w.savedWh) / 1000,
      committedKWh: Number(w.committedWh) / 1000,
      pricePerKWh: formatToken(w.pricePerKWh, 3),
      paid: formatToken(paidTo(w), 4),
      unpaid: w.unpaid > 0n,
    })),
  };
}

export async function stellarView(cfg: StellarConfig, wallet?: string): Promise<StellarView> {
  const s = server(cfg.rpcUrl);
  const source = Keypair.fromSecret(cfg.operatorKey).publicKey();
  const escrow = escrowReader(s, source, cfg.contractId);
  const agents = Object.fromEntries(Object.entries(cfg.agents).map(([label, a]) => [a, label]));
  const name = (a: string) => (a === wallet ? "your home" : (agents[a] ?? "a household wallet"));
  const rows = async (ids: bigint[]) => (await Promise.all(ids.map((id) => escrow.round(id)))).reverse().map((r) => roundRow(r, name));

  const view: StellarView = { contractId: cfg.contractId, tokenCode: cfg.tokenCode, rounds: await rows((await escrow.recent()).slice(-6)) };
  if (wallet) {
    const [device, ids, balance] = await Promise.all([
      escrow.homeDevice(wallet),
      escrow.history(wallet),
      read(s, source, cfg.tokenId, "balance", [sc.address(wallet)]) as Promise<bigint>,
    ]);
    const rounds = await Promise.all(ids.map((id) => escrow.round(id)));
    const earned = rounds.flatMap((r) => r.winners).filter((w) => w.account === wallet && w.unpaid === 0n).reduce((sum, w) => sum + paidTo(w), 0n);
    view.home = { wallet, device, balance: formatToken(balance, 4), earned: formatToken(earned, 4), history: rounds.reverse().map((r) => roundRow(r, name)) };
  }
  return view;
}
