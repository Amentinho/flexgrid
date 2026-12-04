import { describe, expect, it } from "vitest";
import {
  bondFor,
  fromUnits,
  holderFor,
  needsApproval,
  planLocks,
  planSettlement,
  toUnits,
} from "@/lib/hedera/escrow";

const parties = { grid: "0.0.100", escrow: "0.0.200", agent: "0.0.300" };

describe("FLEX amounts", () => {
  it("converts display amounts to units and back", () => {
    expect(toUnits("12.40")).toBe(1240n);
    expect(toUnits("12.4")).toBe(1240n);
    expect(toUnits("7")).toBe(700n);
    expect(toUnits("0.05")).toBe(5n);
    expect(fromUnits(1240n)).toBe("12.40");
    expect(fromUnits(5n)).toBe("0.05");
  });

  it("rejects bad amounts", () => {
    for (const bad of ["", "-1", "1.234", "abc", "1e3"]) expect(() => toUnits(bad)).toThrow();
    expect(() => fromUnits(-1n)).toThrow();
  });

  it("bond is 10% of price rounded up, at least one unit", () => {
    expect(bondFor(1000n)).toBe(100n);
    expect(bondFor(1241n)).toBe(125n); // 124.1 -> 125
    expect(bondFor(1n)).toBe(1n);
    expect(() => bondFor(0n)).toThrow();
  });
});

describe("escrow plan", () => {
  it("award locks the payment from the grid and the bond from the agent", () => {
    const [pay, bond] = planLocks(parties, "r-1", 1240n);
    expect(pay).toMatchObject({ from: "0.0.100", to: "0.0.200", units: 1240n, kind: "payment-lock" });
    expect(bond).toMatchObject({ from: "0.0.300", to: "0.0.200", units: 124n, kind: "bond-lock" });
  });

  it("verified delivery pays price + bond to the agent", () => {
    const t = planSettlement(parties, "r-1", 1240n, true);
    expect(t).toMatchObject({ from: "0.0.200", to: "0.0.300", units: 1364n, kind: "settle" });
  });

  it("failed delivery refunds the grid and forfeits the bond (penalty)", () => {
    const t = planSettlement(parties, "r-1", 1240n, false);
    expect(t).toMatchObject({ from: "0.0.200", to: "0.0.100", units: 1364n, kind: "penalty" });
  });

  it("escrow always ends at zero for a round (locks in == release out)", () => {
    for (const ok of [true, false]) {
      const locked = planLocks(parties, "r", 999n).reduce((s, t) => s + t.units, 0n);
      expect(planSettlement(parties, "r", 999n, ok).units).toBe(locked);
    }
  });

  it("large payouts need human approval; penalties never do", () => {
    const big = planSettlement(parties, "r", toUnits("80"), true);
    const small = planSettlement(parties, "r", toUnits("10"), true);
    const penalty = planSettlement(parties, "r", toUnits("80"), false);
    const threshold = toUnits("50");
    expect(needsApproval(big, threshold)).toBe(true);
    expect(needsApproval(small, threshold)).toBe(false);
    expect(needsApproval(penalty, threshold)).toBe(false);
  });
});

describe("payout vault routing", () => {
  const withVault = { ...parties, vault: "0.0.900" };
  it("holds a round in the vault only when price + bond exceed the threshold and a vault exists", () => {
    expect(holderFor(withVault, 4500n, 5000n)).toBe("0.0.200"); // 45.00 + 4.50 = 49.50
    expect(holderFor(withVault, 4600n, 5000n)).toBe("0.0.900"); // 46.00 + 4.60 = 50.60
    expect(holderFor(parties, 9999n, 5000n)).toBe("0.0.200");
  });
  it("locks and releases through the holder; anything leaving the vault needs approval", () => {
    const locks = planLocks(withVault, "r", 6000n, "0.0.900");
    expect(locks.map((t) => t.to)).toEqual(["0.0.900", "0.0.900"]);
    const pay = planSettlement(withVault, "r", 6000n, true, "0.0.900");
    const pen = planSettlement(withVault, "r", 6000n, false, "0.0.900");
    expect(needsApproval(pay, 5000n, "0.0.900")).toBe(true);
    expect(needsApproval(pen, 5000n, "0.0.900")).toBe(true);
    expect(needsApproval(planSettlement(withVault, "r", 100n, true), 5000n, "0.0.900")).toBe(false);
  });
});
