import { describe, expect, it } from "vitest";
import { clearAuction, type Bid } from "@/lib/market/auction";

const bid = (agent: string, kW: number, price: number): Bid => ({ agent, kW, priceUnits: BigInt(price) });
const agents = (a: { winners: Bid[] }) => a.winners.map((w) => w.agent);

describe("reverse auction", () => {
  it("picks the cheapest set that covers the need, not the cheapest per kW greedily", () => {
    // Need 20 kW. Greedy by price/kW would take boiler (3kW@150=50/kW) first and then need 2 more.
    // Optimal: ev (11kW, 900) + heatpump (9kW, 700) = 1600.
    const award = clearAuction({ kW: 20, capUnits: 5000n }, [
      bid("boiler", 3, 150),
      bid("ev", 11, 900),
      bid("heatpump", 9, 700),
      bid("workshop", 14, 1300),
    ]);
    expect(award.status).toBe("filled");
    expect(agents(award)).toEqual(["ev", "heatpump"]);
    expect(award.totalUnits).toBe(1600n);
    expect(award.coveredKW).toBe(20);
  });

  it("brute force matches a reference over many random cases", () => {
    let s = 1;
    const rnd = () => ((s = (s * 48271) % 2147483647) / 2147483647);
    for (let t = 0; t < 300; t++) {
      const bids = ["a", "b", "c", "d", "e"].map((x) => bid(x, 1 + Math.floor(rnd() * 12), 100 + Math.floor(rnd() * 900)));
      const need = { kW: 5 + Math.floor(rnd() * 25), capUnits: BigInt(500 + Math.floor(rnd() * 3000)) };
      const award = clearAuction(need, bids);
      // reference: cheapest feasible total over all subsets
      let best: bigint | null = null;
      for (let m = 1; m < 32; m++) {
        const chosen = bids.filter((_, i) => m & (1 << i));
        const kW = chosen.reduce((x, b) => x + b.kW, 0);
        const cost = chosen.reduce((x, b) => x + b.priceUnits, 0n);
        if (kW >= need.kW && cost <= need.capUnits && (best === null || cost < best)) best = cost;
      }
      if (best === null) expect(award.status).not.toBe("filled");
      else {
        expect(award.status).toBe("filled");
        expect(award.totalUnits).toBe(best);
      }
      expect(award.totalUnits <= need.capUnits).toBe(true);
    }
  });

  it("never spends more than the cap", () => {
    const award = clearAuction({ kW: 20, capUnits: 1000n }, [bid("ev", 11, 900), bid("heatpump", 9, 700)]);
    expect(award.totalUnits <= 1000n).toBe(true);
    expect(award.status).toBe("partially-filled");
    expect(agents(award)).toEqual(["ev"]); // most kW within the cap
  });

  it("returns unfilled when nothing fits", () => {
    const award = clearAuction({ kW: 10, capUnits: 100n }, [bid("ev", 11, 900)]);
    expect(award).toMatchObject({ status: "unfilled", winners: [], totalUnits: 0n, coveredKW: 0 });
    expect(award.rejected[0].reason).toMatch(/cap/);
  });

  it("breaks ties by fewer winners, then by name", () => {
    const fewer = clearAuction({ kW: 10, capUnits: 9999n }, [bid("a", 5, 500), bid("b", 5, 500), bid("c", 10, 1000)]);
    expect(agents(fewer)).toEqual(["c"]);
    const byName = clearAuction({ kW: 5, capUnits: 9999n }, [bid("z", 5, 500), bid("m", 5, 500)]);
    expect(agents(byName)).toEqual(["m"]);
  });

  it("is independent of bid order", () => {
    const bids = [bid("boiler", 3, 150), bid("ev", 11, 900), bid("heatpump", 9, 700), bid("workshop", 14, 1300)];
    const a = clearAuction({ kW: 17, capUnits: 5000n }, bids);
    const b = clearAuction({ kW: 17, capUnits: 5000n }, [...bids].reverse());
    expect(agents(a)).toEqual(agents(b));
    expect(a.totalUnits).toBe(b.totalUnits);
  });

  it("screens malformed and duplicate bids with reasons", () => {
    const award = clearAuction({ kW: 5, capUnits: 1000n }, [
      bid("ev", 6, 400),
      bid("ev", 6, 100), // duplicate: first one counts
      bid("boiler", 0, 100),
      bid("heatpump", 3, 0),
    ]);
    expect(agents(award)).toEqual(["ev"]);
    expect(award.totalUnits).toBe(400n);
    expect(award.rejected.map((r) => r.reason)).toEqual([
      "duplicate bid from the same agent",
      "kW must be positive",
      "price must be positive",
    ]);
  });

  it("rejects an invalid need", () => {
    expect(() => clearAuction({ kW: 0, capUnits: 10n }, [])).toThrow();
    expect(() => clearAuction({ kW: 5, capUnits: 0n }, [])).toThrow();
  });
});
