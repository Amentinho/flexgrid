import { describe, expect, it } from "vitest";
import { BOND_TOOL, EscrowOnlyBondPolicy, bondViolation } from "@/lib/agents/bond";

const rules = { tokenId: "0.0.100", escrowAccountId: "0.0.200", maxBondUnits: 500n };
const legs = (...pairs: [string, number][]) => ({ tokenId: "0.0.100", tokenTransfers: pairs.map(([accountId, amount]) => ({ tokenId: "0.0.100", accountId, amount })) });

describe("bond policy", () => {
  it("allows one FLEX transfer to escrow within the cap", () => {
    expect(bondViolation(legs(["0.0.200", 120], ["0.0.300", -120]), rules)).toBeNull();
    expect(bondViolation(legs(["0.0.200", 500], ["0.0.300", -500]), rules)).toBeNull();
  });

  it("blocks other tokens, other recipients, several recipients and oversized bonds", () => {
    expect(bondViolation({ ...legs(["0.0.200", 1], ["0.0.300", -1]), tokenId: "0.0.999" }, rules)).toMatch(/not FLEX/);
    expect(bondViolation(legs(["0.0.666", 100], ["0.0.300", -100]), rules)).toMatch(/not the escrow/);
    expect(bondViolation(legs(["0.0.200", 50], ["0.0.666", 50], ["0.0.300", -100]), rules)).toMatch(/one recipient/);
    expect(bondViolation(legs(["0.0.200", 501], ["0.0.300", -501]), rules)).toMatch(/exceeds the cap 5.00/);
  });

  it("handles Long-like amounts from the kit's normaliser", () => {
    const long = (n: number) => ({ toString: () => String(n) });
    expect(bondViolation({ tokenId: "0.0.100", tokenTransfers: [{ accountId: "0.0.200", amount: long(10) }, { accountId: "0.0.300", amount: long(-10) }] }, rules)).toBeNull();
  });

  it("throws inside the kit's lifecycle when it blocks, and ignores other tools", async () => {
    const p = new EscrowOnlyBondPolicy(rules);
    const call = (method: string, params: object) =>
      p.postParamsNormalizationHook({ context: {}, rawParams: {}, normalisedParams: params, client: {} } as never, method);
    await expect(call(BOND_TOOL, legs(["0.0.666", 100], ["0.0.300", -100]))).rejects.toThrow();
    expect(p.lastViolation).toMatch(/not the escrow/);
    await expect(call(BOND_TOOL, legs(["0.0.200", 100], ["0.0.300", -100]))).resolves.toBeUndefined();
    await expect(call("transfer_hbar_tool", {})).resolves.toBeUndefined();
  });
});
