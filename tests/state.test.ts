import { describe, expect, it } from "vitest";
import type { FlexEvent } from "@/lib/hcs/events";
import { encodeEvent } from "@/lib/hcs/events";
import { marketState } from "@/lib/market/state";
import { releaseEventFromApproval } from "@/lib/market/round";

const need = (round: string, hours: number): FlexEvent => ({
  v: 1, round, t: "need", agent: "grid.flexgrid.eth", kW: 20,
  start: "2030-01-15T17:00:00.000Z", end: new Date(Date.parse("2030-01-15T17:00:00.000Z") + hours * 3_600_000).toISOString(), cap: "37.00",
});
const verify = (round: string, agent: string, ok: boolean): FlexEvent => ({ v: 1, round, t: "verify", agent, committedKWh: 10, deliveredKWh: ok ? 10 : 2, ok });
const approval = (state: "required" | "approved", schedule: string, extra: object = {}): Extract<FlexEvent, { t: "approval" }> =>
  ({ v: 1, round: "r2", t: "approval", agent: "ev.flexgrid.eth", amount: "27.50", state, schedule, release: "settle", price: "25.00", ...extra }) as Extract<FlexEvent, { t: "approval" }>;

describe("market state from the HCS log", () => {
  it("rebuilds delivery histories and prunes per agent", () => {
    const s = marketState([
      verify("r1", "ws.x", false),
      verify("r1", "ev.x", true),
      verify("r2", "ws.x", false),
      { v: 1, round: "r2", t: "prune", agent: "ws.x", failures: 2 },
    ]);
    expect(s.histories).toEqual({ "ws.x": [false, false], "ev.x": [true] });
    expect([...s.pruned]).toEqual(["ws.x"]);
  });

  it("derives clearing prices per kWh using the need window length", () => {
    const s = marketState([
      need("r1", 1),
      { v: 1, round: "r1", t: "award", winners: [{ agent: "ev.x", kW: 10, price: "12.00" }], coveredKW: 10, total: "12.00", status: "partially-filled" },
      need("r2", 2),
      { v: 1, round: "r2", t: "award", winners: [{ agent: "ev.x", kW: 5, price: "10.00" }], coveredKW: 5, total: "10.00", status: "partially-filled" },
      { v: 1, round: "r3", t: "award", winners: [], coveredKW: 0, total: "0.00", status: "unfilled" },
    ]);
    expect(s.clearingPerKWh).toEqual([1.2, 1]);
  });

  it("tracks vault releases until approved", () => {
    const s = marketState([approval("required", "0.0.1"), approval("required", "0.0.2"), approval("approved", "0.0.1")]);
    expect(s.pendingApprovals.map((a) => a.schedule)).toEqual(["0.0.2"]);
  });
});

describe("release event after approval", () => {
  it("settle pays the price and returns the bond", () => {
    const e = releaseEventFromApproval(approval("required", "0.0.1"), "0.0.5@1.2?scheduled");
    expect(e).toMatchObject({ t: "settle", paid: "25.00", bondReturned: "2.50", tx: "0.0.5@1.2?scheduled" });
    expect(() => encodeEvent(e)).not.toThrow();
  });

  it("penalty refunds the grid and forfeits the bond", () => {
    const e = releaseEventFromApproval(approval("required", "0.0.1", { release: "penalty", failures: 2 }), "tx");
    expect(e).toMatchObject({ t: "penalty", refunded: "25.00", bondForfeited: "2.50", failures: 2 });
    expect(() => encodeEvent(e)).not.toThrow();
  });
});

describe("readmit", () => {
  const ws = "workshop.flexgrid.eth";
  const readmit: FlexEvent = { v: 1, round: "readmit-1", t: "readmit", agent: ws, reason: "readmitted by the market operator" };

  it("takes the agent out of the pruned set and starts its history afresh", () => {
    const before: FlexEvent[] = [verify("r1", ws, false), verify("r2", ws, false), { v: 1, round: "r2", t: "prune", agent: ws, failures: 2 }];
    expect(marketState(before).pruned.has(ws)).toBe(true);
    const after = marketState([...before, readmit, verify("r3", ws, false)]);
    expect(after.pruned.has(ws)).toBe(false);
    expect(after.histories[ws]).toEqual([false]); // one fresh failure, not three
    expect(() => encodeEvent(readmit)).not.toThrow();
  });
});

describe("governed rewards (Bloxchain, Sepolia)", () => {
  const acct = "0x202dbA086191EB7e91D422f17Ea3c15C185404B5";
  const reward = (state: "requested" | "approved" | "rejected", bloxTx?: string): FlexEvent =>
    ({ v: 1, round: "r9", t: "reward", agent: "ev.flexgrid.eth", state, wei: "108000000000000", account: acct, ...(bloxTx ? { bloxTx } : {}) }) as FlexEvent;

  it("keeps a requested reward pending until it is approved", () => {
    expect(marketState([reward("requested", "15"), reward("requested", "16")]).pendingRewards.map((r) => r.bloxTx)).toEqual(["15", "16"]);
    // the account address may come back in a different case: still the same reward
    const approved = { ...reward("approved", "15"), account: acct.toLowerCase() } as FlexEvent;
    expect(marketState([reward("requested", "15"), reward("requested", "16"), approved]).pendingRewards.map((r) => r.bloxTx)).toEqual(["16"]);
  });

  it("never lists a rejected request as pending", () => {
    expect(marketState([reward("rejected")]).pendingRewards).toEqual([]);
  });

  it("rejects a wei amount that is not whole digits", () => {
    expect(() => encodeEvent({ ...reward("requested", "1"), wei: "0.1" } as FlexEvent)).toThrow();
    expect(() => encodeEvent(reward("requested", "1"))).not.toThrow();
  });
});
