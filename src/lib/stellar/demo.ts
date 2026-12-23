/**
 * The judge demo: "Marta earns euros for pausing her EV at peak time". Marta is a fictional household; her EV
 * charger is the fleet's EV account. It runs on the recorded evening peak (REAL grid data, SIMULATED meters) with
 * the fixed bidding rules, so it behaves the same every time and needs no AI service.
 */
import { read, sc, server } from "./chain";
import { READ_ONLY, type StellarConfig, type StellarPublic } from "./config";
import { escrowReader } from "./escrow";
import { roundAllowed } from "./limits";
import { UNITS } from "./config";
import { recorded } from "./replay-data";
import { replayGrid } from "./replay";
import { runStellarRound, type RoundEvent } from "./round";

export interface DemoStep {
  title: string;
  text: string;
  link?: { href: string; label: string };
}

const txLink = (hash: string) => ({ href: `https://stellar.expert/explorer/testnet/tx/${hash}`, label: "See it on Stellar" });
const kWh = (wh: bigint) => `${(Number(wh) / 1000).toFixed(2)} kWh`;
const NAMES: Record<string, string> = { ev: "Marta's EV charger", heatpump: "a heat pump", boiler: "a water heater", workshop: "a workshop" };
const list = (items: string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/** A round's progress in plain words. Returns nothing for events Marta's story does not need. */
export function tell(e: RoundEvent): DemoStep | null {
  switch (e.type) {
    case "need":
      return {
        title: "The grid is under strain",
        text: `It is a recorded evening in Spain. Electricity costs €${Math.round(e.peakEurPerMWh)} per MWh, well above the average of €${Math.round(e.meanEurPerMWh)}. The grid will pay homes and businesses to use less for ${e.hours === 1 ? "an hour" : `${e.hours} hours`}.`,
      };
    case "bids": {
      const marta = e.bids.find((b) => b.device === "ev");
      if (!marta) return { title: "Marta sits this one out", text: "Her car needs the charge, so her charger makes no offer." };
      const others = e.bids.length - 1;
      return {
        title: "Marta offers to pause her EV",
        text: `Her charger offers to stop (${marta.kW} kW) for ${marta.pricePerKWh.toFixed(3)} EURC per kWh saved. ${others === 1 ? "One other device makes an offer" : `${others} other devices make offers`} too.`,
      };
    }
    case "auction":
      return e.winners.includes("ev")
        ? { title: "Marta's offer is accepted", text: `The cheapest offers that cover what the grid needs win: ${list(e.winners.map((w) => NAMES[w] ?? w))}.` }
        : { title: "Marta's offer was not needed", text: `This time ${list(e.winners.map((w) => NAMES[w] ?? w))} covered the need.` };
    case "opened":
      return { title: "The money is set aside first", text: `${e.deposit} ${e.token} is locked in a contract on Stellar before anyone does anything.`, link: txLink(e.hash) };
    case "metered":
      return e.device === "ev"
        ? { title: "Marta's meter reports", text: `Without the event her charger would have used ${kWh(e.normalWh)}. It used ${kWh(e.usedWh)}: the ${e.cause}. The meter signs both figures. (The meter is simulated.)` }
        : null;
    case "paid": {
      const marta = e.payouts.find((p) => p.device === "ev");
      return {
        title: marta ? `Marta earns ${marta.amount} ${e.token}` : "The winners are paid",
        text: `The contract checked the meter's signature, then paid ${marta ? "her" : "them"} and returned what was left to the grid operator. Testnet money, with no real value.`,
        link: txLink(e.hash),
      };
    }
  }
}

export type Readiness = { ok: true } | { ok: false; message: string; retryAfterS?: number };

/** Friendly reasons the demo cannot run right now, checked before anything is sent. */
export function readiness(x: { gate: ReturnType<typeof roundAllowed>; tokenUnits: bigint; xlm: number }): Readiness {
  if (x.tokenUnits < 2n * UNITS) return { ok: false, message: "The demo has run out of testnet EURC to pay with. The earlier receipts still work, and the README says how to top it up." };
  if (x.xlm < 100) return { ok: false, message: "The demo has run low on testnet XLM for network fees. The earlier receipts still work, and the README says how to top it up." };
  if (!x.gate.ok) return { ok: false, message: x.gate.error, retryAfterS: x.gate.retryAfterS };
  return { ok: true };
}

export const receiptPath = (account: string, round: bigint) => `/stellar/receipt/${account}/${round}`;

export async function demoState(cfg: StellarPublic, unlimited: boolean): Promise<Readiness & { lastReceipt: string | null }> {
  const s = server(cfg.rpcUrl);
  const escrow = escrowReader(s, cfg.operator, cfg.contractId);
  const marta = await escrow.account(cfg.agents.ev);
  const last = marta?.receipts[0];
  const lastReceipt = last ? receiptPath(cfg.agents.ev, last.round) : null;
  if (!cfg.canRun) return { ok: false, message: READ_ONLY, lastReceipt };
  const [stats, tokenUnits, account] = await Promise.all([
    escrow.stats(),
    read(s, cfg.operator, cfg.tokenId, "balance", [sc.address(cfg.operator)]) as Promise<bigint>,
    s.getAccountEntry(cfg.operator),
  ]);
  const gate = unlimited ? ({ ok: true } as const) : roundAllowed(stats, Math.floor(Date.now() / 1000), cfg);
  return { ...readiness({ gate, tokenUnits, xlm: Number(account.balance) / 1e7 }), lastReceipt };
}

/** Run the story once. Returns where Marta's receipt is, or null if she was not paid. */
export async function runDemo(cfg: StellarConfig, step: (s: DemoStep) => void): Promise<string | null> {
  let paid = false;
  const { id } = await runStellarRound({
    cfg,
    llm: null,
    unlimited: true,
    replay: true,
    outdoorC: recorded.outdoorC,
    grid: replayGrid(new Date(), 12, 24),
    on: (e) => {
      if (e.type === "paid") paid = e.payouts.some((p) => p.device === "ev");
      const told = tell(e);
      if (told) step(told);
    },
  });
  return paid && id !== null ? receiptPath(cfg.agents.ev, id) : null;
}
