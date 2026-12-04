import { describe, expect, it } from "vitest";
import { clearAuction, type Bid } from "@/lib/market/auction";
import { resolveRound, type RoundContext } from "@/lib/market/resolve";
import { encodeEvent } from "@/lib/hcs/events";
import type { SimProfile } from "@/lib/sim/meter";
import * as meter from "@/lib/sim/meter";

const ctx = (over: Partial<RoundContext> = {}): RoundContext => ({
  round: "r-1",
  seed: 42,
  hours: 1,
  grid: "0.0.100",
  escrow: "0.0.200",
  accounts: { ev: "0.0.301", heatpump: "0.0.302", boiler: "0.0.303", workshop: "0.0.304" },
  ensName: (a) => `${a}.flexgrid.eth`,
  histories: {},
  approvalThresholdUnits: 5000n,
  ...over,
});

const bid = (agent: string, kW: number, price: number): Bid => ({ agent, kW, priceUnits: BigInt(price) });

// Force outcomes by swapping in always-deliver / always-fail profiles for a test.
const always = (ok: boolean): SimProfile => ({
  baselineKW: 20,
  pFail: ok ? 0 : 1,
  failShare: [0.2, 0.3],
  okShare: [1, 1],
  baselineNoise: 0,
});

function withProfiles(map: Record<string, SimProfile>, fn: () => void) {
  const saved = { ...meter.SIM_PROFILES };
  Object.assign(meter.SIM_PROFILES, map);
  try {
    fn();
  } finally {
    Object.assign(meter.SIM_PROFILES, saved);
  }
}

describe("round resolution", () => {
  it("verified winner is paid price + bond; failed winner refunds the grid and loses the bond", () => {
    withProfiles({ ev: always(true), workshop: always(false) }, () => {
      const award = clearAuction({ kW: 20, capUnits: 9000n }, [bid("ev", 8, 1000), bid("workshop", 12, 2000)]);
      const [ev, ws] = resolveRound(ctx(), award);

      expect(ev.verification.ok).toBe(true);
      expect(ev.transfer).toMatchObject({ from: "0.0.200", to: "0.0.301", units: 1100n, kind: "settle" });

      expect(ws.verification.ok).toBe(false);
      expect(ws.transfer).toMatchObject({ from: "0.0.200", to: "0.0.100", units: 2200n, kind: "penalty" });
    });
  });

  it("emits valid HCS events, readings labelled simulated, with the release tx id", () => {
    withProfiles({ ev: always(true), workshop: always(false) }, () => {
      const award = clearAuction({ kW: 20, capUnits: 9000n }, [bid("ev", 8, 1000), bid("workshop", 12, 2000)]);
      const [ev, ws] = resolveRound(ctx(), award);
      const evEvents = ev.events("0.0.200@1.1");
      expect(evEvents.map((e) => e.t)).toEqual(["reading", "verify", "settle"]);
      expect(evEvents[0]).toMatchObject({ source: "simulated-meter", agent: "ev.flexgrid.eth" });
      expect(evEvents[2]).toMatchObject({ paid: "10.00", bondReturned: "1.00", tx: "0.0.200@1.1" });
      const wsEvents = ws.events("0.0.200@2.2");
      expect(wsEvents[2]).toMatchObject({ t: "penalty", bondForfeited: "2.00", refunded: "20.00", failures: 1 });
      for (const e of [...evEvents, ...wsEvents]) expect(() => encodeEvent(e)).not.toThrow();
    });
  });

  it("a second failure within three rounds triggers a prune event", () => {
    withProfiles({ workshop: always(false) }, () => {
      const award = clearAuction({ kW: 10, capUnits: 9000n }, [bid("workshop", 12, 2000)]);
      const [first] = resolveRound(ctx({ histories: { workshop: [true, true] } }), award);
      expect(first.standing.prune).toBe(false);
      expect(first.events("tx").some((e) => e.t === "prune")).toBe(false);

      const [second] = resolveRound(ctx({ round: "r-2", histories: { workshop: first.history } }), award);
      expect(second.history).toEqual([true, true, false, false]);
      expect(second.standing.prune).toBe(true);
      expect(second.events("tx").at(-1)).toMatchObject({ t: "prune", agent: "workshop.flexgrid.eth", failures: 2 });
    });
  });

  it("flags large payouts for human approval, never penalties", () => {
    withProfiles({ ev: always(true), workshop: always(false) }, () => {
      const award = clearAuction({ kW: 20, capUnits: 99999n }, [bid("ev", 8, 6000), bid("workshop", 12, 7000)]);
      const [ev, ws] = resolveRound(ctx(), award);
      expect(ev.needsApproval).toBe(true);
      expect(ws.needsApproval).toBe(false);
    });
  });

  it("with a vault, large rounds settle from the vault and always need the approver", () => {
    withProfiles({ ev: always(true), workshop: always(false), boiler: always(true) }, () => {
      const award = clearAuction({ kW: 25, capUnits: 99999n }, [bid("ev", 8, 6000), bid("workshop", 12, 7000), bid("boiler", 3, 100)]);
      const byAgent = Object.fromEntries(resolveRound(ctx({ vault: "0.0.900" }), award).map((o) => [o.agent, o]));
      expect(byAgent.ev.transfer).toMatchObject({ from: "0.0.900", to: "0.0.301", kind: "settle" });
      expect(byAgent.ev.needsApproval).toBe(true);
      expect(byAgent.workshop.transfer).toMatchObject({ from: "0.0.900", to: "0.0.100", kind: "penalty" });
      expect(byAgent.workshop.needsApproval).toBe(true); // the vault's 2-of-2 key requires it
      expect(byAgent.boiler.transfer.from).toBe("0.0.200"); // small round: plain escrow, no approval
      expect(byAgent.boiler.needsApproval).toBe(false);
    });
  });

  it("is deterministic for the real profiles and the same seed", () => {
    const award = clearAuction({ kW: 25, capUnits: 9000n }, [bid("ev", 8, 1000), bid("heatpump", 4, 500), bid("workshop", 13, 1500)]);
    const a = resolveRound(ctx(), award).map((o) => [o.reading, o.verification.ok]);
    const b = resolveRound(ctx(), award).map((o) => [o.reading, o.verification.ok]);
    expect(a).toEqual(b);
  });

  it("refuses a winner without a Hedera account", () => {
    const award = clearAuction({ kW: 5, capUnits: 9000n }, [bid("toaster", 6, 100)]);
    expect(() => resolveRound(ctx(), award)).toThrow(/no Hedera account/);
  });
});
