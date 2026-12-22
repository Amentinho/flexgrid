import { Address, Keypair, Operation, hash, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { access } from "../../src/lib/stellar/access";
import { walletAddress } from "../../src/lib/stellar/address";
import { ACCOUNT_WASM_HASH, WEBAUTHN_VERIFIER } from "../../src/lib/stellar/config";
import { paidTo, parseRound } from "../../src/lib/stellar/escrow";
import { planNeedSpain } from "../../src/lib/agents/grid";
import { isReplay, openedAt, roundAllowed, roundId } from "../../src/lib/stellar/limits";
import { committedWh, formatToken, payout, pricePerKWh } from "../../src/lib/stellar/money";
import { replayGrid } from "../../src/lib/stellar/replay";
import { checkDeployment } from "../../src/lib/stellar/sponsor";

describe("money", () => {
  it("turns a winning bid into a price per kWh", () => {
    // 3 kW for 1 h at 0.03 per kWh = 9 cents
    const wh = committedWh(3, 1);
    expect(wh).toBe(3000n);
    expect(pricePerKWh(9n, wh)).toBe(300_000n);
    expect(payout(300_000n, 2_936n, wh)).toBe(880_800n);
  });
  it("never pays above the committed energy, and formats 7 decimals", () => {
    expect(payout(300_000n, 9_999n, 3_000n)).toBe(900_000n);
    expect(formatToken(880_800n, 4)).toBe("0.0880");
    expect(formatToken(12_345_678_900n)).toBe("1234.56");
  });
});

describe("round from contract storage", () => {
  it("reads state and amounts", () => {
    const r = parseRound(7n, { token: "t", deposit: 900_000n, deadline: 1n, state: ["Settled"], winners: [{ account: "a", price_per_kwh: 300_000n, committed_wh: 3000n, saved_wh: 1500n, unpaid: 0n }] });
    expect(r.state).toBe("Settled");
    expect(paidTo(r.winners[0])).toBe(450_000n);
  });
});

describe("open-demo limits", () => {
  const l = { cooldownS: 120, roundsPerDay: 2 };
  it("applies the cooldown and the daily cap from the round ids", () => {
    expect(roundAllowed([], 1000, l).ok).toBe(true);
    expect(roundAllowed([950n], 1000, l)).toMatchObject({ ok: false, retryAfterS: 70 });
    expect(roundAllowed([100n, 500n], 1000, l).ok).toBe(false);
    expect(roundAllowed([100n, 500n], 100 + 86_400, l).ok).toBe(true);
  });
  it("is read-only in production unless opened or given the admin token", () => {
    const req = (token?: string) => ({ url: "https://example.org/x", headers: new Headers(token ? { "x-admin-token": token } : {}) });
    const env = { NODE_ENV: "production", ADMIN_TOKEN: "s3cret" } as NodeJS.ProcessEnv;
    expect(access(req(), env).ok).toBe(false);
    expect(access(req("wrong!"), env).ok).toBe(false);
    expect(access(req("s3cret"), env)).toEqual({ ok: true, public: false });
    expect(access(req(), { ...env, PUBLIC_DEMO: "on" })).toEqual({ ok: true, public: true });
  });
});

describe("sponsored wallet deployment", () => {
  const deployer = Keypair.random();
  const credential = Buffer.from("credential-id");
  const passkey = xdr.ScVal.scvVec([nativeToScVal("External", { type: "symbol" }), new Address(WEBAUTHN_VERIFIER).toScVal(), xdr.ScVal.scvBytes(Buffer.alloc(80, 1))]);

  function payload(o: { wasm?: string; signers?: xdr.ScVal[]; policies?: xdr.ScVal; sourceAuth?: boolean } = {}) {
    const op = Operation.createCustomContract({
      address: new Address(deployer.publicKey()),
      wasmHash: Buffer.from(o.wasm ?? ACCOUNT_WASM_HASH, "hex"),
      salt: hash(credential),
      constructorArgs: [xdr.ScVal.scvVec(o.signers ?? [passkey]), o.policies ?? xdr.ScVal.scvMap([])],
    });
    const body = op.body as unknown as { invokeHostFunctionOp: { hostFunction: xdr.HostFunction } };
    const func = body.invokeHostFunctionOp.hostFunction as Extract<xdr.HostFunction, { type: "hostFunctionTypeCreateContractV2" }>;
    const credentials = o.sourceAuth
      ? xdr.SorobanCredentials.sorobanCredentialsSourceAccount()
      : xdr.SorobanCredentials.sorobanCredentialsAddress(
          new xdr.SorobanAddressCredentials({ address: new Address(deployer.publicKey()).toScAddress(), nonce: 1n, signatureExpirationLedger: 10, signature: xdr.ScVal.scvVoid() }),
        );
    const entry = new xdr.SorobanAuthorizationEntry({
      credentials,
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(func.createContractV2),
        subInvocations: [],
      }),
    });
    return { func: func.toXdr("base64"), auth: [entry.toXdr("base64")] };
  }

  it("accepts a passkey wallet and derives its address from the passkey id", () => {
    expect(checkDeployment(payload()).contractId).toBe(walletAddress(deployer.publicKey(), credential));
  });
  it("refuses anything else the sponsor might be asked to pay for", () => {
    expect(() => checkDeployment(payload({ wasm: "11".repeat(32) }))).toThrow(/unknown code/);
    expect(() => checkDeployment(payload({ sourceAuth: true }))).toThrow(/uses the sponsor/);
    expect(() => checkDeployment(payload({ signers: [passkey, passkey] }))).toThrow(/one passkey/);
    expect(() => checkDeployment(payload({ policies: xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: new Address(WEBAUTHN_VERIFIER).toScVal(), val: xdr.ScVal.scvVoid() })]) }))).toThrow(/policies/);
    expect(() => checkDeployment({ func: "AAAA", auth: [] })).toThrow();
  });
});

describe("replay of the recorded day", () => {
  it("labels replayed rounds on chain and keeps the opening time", () => {
    const id = roundId(1_000_000, true);
    expect(isReplay(id)).toBe(true);
    expect(openedAt(id)).toBe(1_000_000);
    expect(isReplay(roundId(1_000_000, false))).toBe(false);
    expect(roundAllowed([id], 1_000_010, { cooldownS: 120, roundsPerDay: 9 }).ok).toBe(false);
  });
  it("finds a morning and an evening peak in the real prices", () => {
    for (const [from, to] of [[0, 12], [12, 24]]) {
      const { data, at } = replayGrid(new Date(), from, to);
      const need = planNeedSpain(data, at);
      expect(need).not.toBeNull();
      expect(need!.window.start.getTime()).toBeGreaterThanOrEqual(at.getTime());
    }
  });
});
