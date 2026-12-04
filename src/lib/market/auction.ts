/**
 * Reverse auction for demand flexibility (pay-as-bid).
 *
 * The grid needs `kW` of reduction and will pay at most `capUnits` in total.
 * Each agent bids at most once, all-or-nothing: "I will shed kW for priceUnits".
 * The winning set is the cheapest subset whose kW covers the need within the cap.
 * With a handful of agents an exact search over all subsets is instant and auditable.
 */

export interface Need {
  kW: number;
  capUnits: bigint; // FLEX smallest units
}

export interface Bid {
  agent: string; // ENS name or label
  kW: number;
  priceUnits: bigint;
}

export type AwardStatus = "filled" | "partially-filled" | "unfilled";

export interface Award {
  winners: Bid[];
  coveredKW: number;
  totalUnits: bigint;
  status: AwardStatus;
  /** Bids dropped before clearing, with the reason (shown in the UI and logged). */
  rejected: { bid: Bid; reason: string }[];
}

export const MAX_BIDS = 16; // 2^16 subsets — far above the fleet size, still instant

const EPS = 1e-9;

/** Drop bids that can never win or are malformed. Keeps the first bid per agent. */
export function screenBids(need: Need, bids: Bid[]): { valid: Bid[]; rejected: Award["rejected"] } {
  const valid: Bid[] = [];
  const rejected: Award["rejected"] = [];
  const seen = new Set<string>();
  for (const bid of bids) {
    let reason: string | null = null;
    if (seen.has(bid.agent)) reason = "duplicate bid from the same agent";
    else if (!(bid.kW > 0) || !Number.isFinite(bid.kW)) reason = "kW must be positive";
    else if (bid.priceUnits <= 0n) reason = "price must be positive";
    else if (bid.priceUnits > need.capUnits) reason = "price above the grid's cap";
    if (reason) rejected.push({ bid, reason });
    else {
      valid.push(bid);
      seen.add(bid.agent);
    }
  }
  return { valid, rejected };
}

interface Candidate {
  bids: Bid[];
  kW: number;
  cost: bigint;
}

const names = (c: Candidate) => c.bids.map((b) => b.agent).sort().join(",");

/** Deterministic preference: cheaper, then fewer winners, then alphabetical agent names. */
function better(a: Candidate, b: Candidate): boolean {
  if (a.cost !== b.cost) return a.cost < b.cost;
  if (a.bids.length !== b.bids.length) return a.bids.length < b.bids.length;
  return names(a) < names(b);
}

/** For partial fills: more kW covered first, then the same order as above. */
function betterPartial(a: Candidate, b: Candidate): boolean {
  if (Math.abs(a.kW - b.kW) > EPS) return a.kW > b.kW;
  return better(a, b);
}

export function clearAuction(need: Need, bids: Bid[]): Award {
  if (!(need.kW > 0) || need.capUnits <= 0n) throw new Error("need must have positive kW and cap");
  const { valid, rejected } = screenBids(need, bids);
  if (valid.length > MAX_BIDS) throw new Error(`too many bids (${valid.length} > ${MAX_BIDS})`);

  let full: Candidate | null = null;
  let partial: Candidate | null = null;
  const n = valid.length;

  for (let mask = 1; mask < 1 << n; mask++) {
    const c: Candidate = { bids: [], kW: 0, cost: 0n };
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i)) {
        c.bids.push(valid[i]);
        c.kW += valid[i].kW;
        c.cost += valid[i].priceUnits;
      }
    }
    if (c.cost > need.capUnits) continue;
    if (c.kW + EPS >= need.kW) {
      if (!full || better(c, full)) full = c;
    } else if (!partial || betterPartial(c, partial)) {
      partial = c;
    }
  }

  const pick = full ?? partial;
  if (!pick) return { winners: [], coveredKW: 0, totalUnits: 0n, status: "unfilled", rejected };
  return {
    winners: [...pick.bids].sort((a, b) => (a.agent < b.agent ? -1 : 1)),
    coveredKW: Math.round(pick.kW * 1000) / 1000,
    totalUnits: pick.cost,
    status: full ? "filled" : "partially-filled",
    rejected,
  };
}
