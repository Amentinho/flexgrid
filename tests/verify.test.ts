import { describe, expect, it } from "vitest";
import { standing, verifyDelivery } from "@/lib/market/verify";

describe("delivery verification", () => {
  it("passes at exactly 90% of the committed energy", () => {
    const v = verifyDelivery(10, 1, { beforeKWh: 14, afterKWh: 5 });
    expect(v).toEqual({ committedKWh: 10, deliveredKWh: 9, ratio: 0.9, ok: true });
  });

  it("fails just below 90%", () => {
    expect(verifyDelivery(10, 1, { beforeKWh: 14, afterKWh: 5.1 }).ok).toBe(false);
  });

  it("scales the commitment by the window length", () => {
    const v = verifyDelivery(4, 2, { beforeKWh: 10, afterKWh: 2.5 });
    expect(v.committedKWh).toBe(8);
    expect(v.deliveredKWh).toBe(7.5);
    expect(v.ok).toBe(true); // 93.75%
  });

  it("treats higher-than-baseline use as zero delivery, never negative", () => {
    const v = verifyDelivery(5, 1, { beforeKWh: 5, afterKWh: 7 });
    expect(v.deliveredKWh).toBe(0);
    expect(v.ok).toBe(false);
  });

  it("over-delivery is fine", () => {
    expect(verifyDelivery(5, 1, { beforeKWh: 10, afterKWh: 0 }).ok).toBe(true);
  });

  it("rejects an empty commitment", () => {
    expect(() => verifyDelivery(0, 1, { beforeKWh: 1, afterKWh: 0 })).toThrow();
    expect(() => verifyDelivery(1, 0, { beforeKWh: 1, afterKWh: 0 })).toThrow();
  });
});

describe("prune rule (2 failures in the last 3 awarded rounds)", () => {
  it("does not prune on a single failure", () => {
    expect(standing([true, false, true]).prune).toBe(false);
    expect(standing([false]).prune).toBe(false);
  });

  it("prunes on the second failure inside the window", () => {
    expect(standing([false, false])).toMatchObject({ failuresInWindow: 2, prune: true });
    expect(standing([true, false, true, false]).prune).toBe(true); // last 3: F,T,F
  });

  it("old failures fall out of the window", () => {
    // last 3 = T,T,F -> only one failure in window
    expect(standing([false, true, true, false])).toMatchObject({ failuresInWindow: 1, totalFailures: 2, prune: false });
  });

  it("an empty history is in good standing", () => {
    expect(standing([])).toEqual({ failuresInWindow: 0, totalFailures: 0, prune: false });
  });
});
