/**
 * The buyer's view: what the grid side paid and got, from the rounds the contract still holds (the last 12; older
 * ones are overwritten). Winners get anonymous labels. Meter readings are SIMULATED.
 */
import { server } from "./chain";
import type { StellarPublic } from "./config";
import { escrowReader, type Round } from "./escrow";
import { formatToken } from "./money";

export interface BuyerView {
  contractId: string;
  tokenCode: string;
  rounds: number;
  fromRound: string | null;
  toRound: string | null;
  savedKWh: number;
  paid: string;
  /** Total paid over total kWh saved, or null before any saving. */
  perKWh: string | null;
  rows: { round: string; at: string; replay: boolean; who: string; savedKWh: number; paid: string; receipt: string | null }[];
}

/** `stored` holds "account/round" for every receipt the contract still has. */
export function summarise(rounds: Round[], stored: Set<string>, contractId: string, tokenCode: string): BuyerView {
  const settled = rounds.filter((r) => r.state === "Settled").sort((a, b) => Number(b.id - a.id));
  const labels = new Map<string, string>();
  const who = (account: string) => {
    if (!labels.has(account)) labels.set(account, `Participant ${labels.size + 1}`);
    return labels.get(account)!;
  };
  let savedWh = 0n;
  let paid = 0n;
  const rows = settled.flatMap((r) =>
    r.winners.map((w) => {
      savedWh += w.savedWh;
      paid += w.paid;
      return {
        round: String(r.id),
        at: new Date(Number(r.openedAt) * 1000).toISOString(),
        replay: r.replay,
        who: who(w.account),
        savedKWh: Number(w.savedWh) / 1000,
        paid: formatToken(w.paid, 4),
        receipt: stored.has(`${w.account}/${r.id}`) ? `/stellar/receipt/${w.account}/${r.id}` : null,
      };
    }),
  );
  return {
    contractId,
    tokenCode,
    rounds: settled.length,
    fromRound: settled.length ? String(settled[settled.length - 1].id) : null,
    toRound: settled.length ? String(settled[0].id) : null,
    savedKWh: Number(savedWh) / 1000,
    paid: formatToken(paid, 4),
    perKWh: savedWh > 0n ? formatToken((paid * 1000n) / savedWh, 4) : null,
    rows,
  };
}

export async function buyerView(cfg: StellarPublic): Promise<BuyerView> {
  const escrow = escrowReader(server(cfg.rpcUrl), cfg.operator, cfg.contractId);
  const rounds = await escrow.rounds();
  const accounts = [...new Set(rounds.flatMap((r) => r.winners.map((w) => w.account)))];
  const stored = new Set<string>();
  await Promise.all(accounts.map(async (a) => (await escrow.account(a))?.receipts.forEach((x) => stored.add(`${a}/${x.round}`))));
  return summarise(rounds, stored, cfg.contractId, cfg.tokenCode);
}
