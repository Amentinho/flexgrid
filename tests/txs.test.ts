import { describe, expect, it } from "vitest";
import { extractTxs } from "@/lib/dashboard/txs";

describe("live transactions from the round log", () => {
  it("finds Hedera and Sepolia transactions once each, with what they were for", () => {
    const h = "0x" + "ab".repeat(32);
    const log = [
      "r-1: need 13 kW …",
      "  ev: verified; settle 0.44 FLEX  0.0.11731663@1796485213.123456789",
      "  ENS: ev agent wrote its own status to ev.flexgrid.eth (" + h + ")",
      "  ev: verified again 0.0.11731663@1796485213.123456789",
      "  vault 0.0.5@1.2?scheduled",
    ].join("\n");
    const txs = extractTxs(log);
    expect(txs.map((t) => t.chain)).toEqual(["Hedera", "Sepolia", "Hedera"]);
    expect(txs[0]).toMatchObject({ id: "0.0.11731663@1796485213.123456789", what: "ev: verified; settle 0.44 FLEX" });
    expect(txs[1].what).toBe("ENS: ev agent wrote its own status to ev.flexgrid.eth");
    expect(txs[2].id).toBe("0.0.5@1.2?scheduled");
  });
});
