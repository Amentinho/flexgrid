import { Address, Keypair, Operation, hash, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { access } from "../../src/lib/stellar/access";
import { walletAddress } from "../../src/lib/stellar/address";
import { ACCOUNT_WASM_HASH, WEBAUTHN_VERIFIER } from "../../src/lib/stellar/config";
import { parseAccount, parseRound } from "../../src/lib/stellar/escrow";
import { planNeedSpain } from "../../src/lib/agents/grid";
import { readiness, tell } from "../../src/lib/stellar/demo";
import { summarise } from "../../src/lib/stellar/buyer";
import { DEPLOYMENT, loadStellarPublic } from "../../src/lib/stellar/config";
import { explainLoss } from "../../src/lib/stellar/explain";
import { roundAllowed } from "../../src/lib/stellar/limits";
import { findSettlement, receiptFrom } from "../../src/lib/stellar/receipt";
import { meterKey, meterPublicKey, readingMessage, signReading, verifyReading } from "../../src/lib/stellar/meter";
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

describe("rounds and accounts from contract storage", () => {
  const amounts = { saved_wh: 1500n, committed_wh: 3000n, price_per_kwh: 300_000n, paid: 450_000n, delivered: true };
  it("drops the padding the contract adds to keep entries a fixed size", () => {
    const winner = { account: "a", ...amounts };
    const r = parseRound({ id: 7n, token: "t", deposit: 900_000n, opened_at: 5n, deadline: 9n, state: 1, replay: true, count: 1, winners: [winner, { ...winner, account: "padding" }] });
    expect(r).toMatchObject({ state: "Settled", replay: true, winners: [{ account: "a", paid: 450_000n }] });
    expect(r.winners).toHaveLength(1);
  });
  it("lists an account's receipts newest first", () => {
    const receipt = (round: bigint) => ({ round, at: round, replay: false, normal_wh: 3000n, used_wh: 1500n, signature: new Uint8Array(64), ...amounts });
    const a = parseAccount({ device: "ev", meter: new Uint8Array(32), earned: 900_000n, receipts: [receipt(4n), receipt(0n), receipt(9n)] });
    expect(a.receipts.map((x) => x.round)).toEqual([9n, 4n]);
  });
});

describe("open-demo limits", () => {
  const l = { cooldownS: 120, roundsPerDay: 2 };
  const stats = (lastOpenedAt: number, today: number) => ({ day: BigInt(Math.floor(lastOpenedAt / 86_400)), today, lastOpenedAt: BigInt(lastOpenedAt) });
  it("applies the cooldown and the daily cap", () => {
    expect(roundAllowed(stats(0, 0), 1000, l).ok).toBe(true);
    expect(roundAllowed(stats(950, 1), 1000, l)).toMatchObject({ ok: false, retryAfterS: 70 });
    expect(roundAllowed(stats(500, 2), 1000, l).ok).toBe(false);
    expect(roundAllowed(stats(500, 2), 500 + 86_400, l).ok).toBe(true);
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
  it("finds a morning and an evening peak in the real prices", () => {
    for (const [from, to] of [[0, 12], [12, 24]]) {
      const { data, at } = replayGrid(new Date(), from, to);
      const need = planNeedSpain(data, at);
      expect(need).not.toBeNull();
      expect(need!.window.start.getTime()).toBeGreaterThanOrEqual(at.getTime());
    }
  });
});

describe("signed meter readings", () => {
  const reading = { contractId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM", round: 7n, account: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", device: "ev", normalWh: 11_000n, usedWh: 150n };
  it("encodes the same bytes as the contract (test.rs has the same vector)", () => {
    expect(readingMessage(reading, Buffer.alloc(32)).toString("hex")).toBe("0000001000000001000000080000000f0000000772656164696e67000000000d0000002000000000000000000000000000000000000000000000000000000000000000000000001200000001000000000000000000000000000000000000000000000000000000000000000100000005000000000000000700000012000000000000000000000000000000000000000000000000000000000000000000000000000000000000000f0000000265760000000000050000000000002af8000000050000000000000096");
  });
  it("gives each account its own key, and signs nothing that can be reused", () => {
    const { signature } = signReading("secret", reading);
    const key = meterPublicKey("secret", reading.account);
    expect(verifyReading(key, reading, signature)).toBe(true);
    expect(verifyReading(key, { ...reading, round: 8n }, signature)).toBe(false);
    expect(verifyReading(key, { ...reading, device: "boiler" }, signature)).toBe(false);
    expect(verifyReading(key, { ...reading, usedWh: 0n }, signature)).toBe(false);
    expect(meterKey("secret", "another account").publicKey()).not.toBe(meterKey("secret", reading.account).publicKey());
  });
});

describe("savings receipt", () => {
  it("finds the settlement by the ledger time the contract recorded", () => {
    const tx = (hash: string, created_at: string, successful = true) => ({ hash, created_at, successful });
    const at = BigInt(Date.parse("2030-01-01T10:00:05Z") / 1000);
    expect(findSettlement([tx("later", "2030-01-01T10:00:10Z"), tx("failed", "2030-01-01T10:00:05Z", false), tx("this", "2030-01-01T10:00:05Z")], at)).toBe("this");
    expect(findSettlement([tx("later", "2030-01-01T10:00:10Z")], at)).toBeNull();
  });
  it("picks the account's receipt for the round", () => {
    const account = parseAccount({ device: "ev", meter: new Uint8Array(32), earned: 0n, receipts: [{ round: 4n, at: 1n, replay: false, normal_wh: 2n, used_wh: 1n, signature: new Uint8Array(64), saved_wh: 1n, committed_wh: 2n, price_per_kwh: 3n, paid: 4n, delivered: true }] });
    expect(receiptFrom(account, 4n)?.paid).toBe(4n);
    expect(receiptFrom(account, 5n)).toBeNull();
  });
});

describe("judge demo", () => {
  const ready = { gate: { ok: true as const }, tokenUnits: 100_000_000n, xlm: 5000 };
  it("says in plain words why it cannot run", () => {
    expect(readiness(ready)).toEqual({ ok: true });
    expect(readiness({ ...ready, tokenUnits: 0n })).toMatchObject({ ok: false, message: expect.stringContaining("run out of testnet EURC") });
    expect(readiness({ ...ready, xlm: 3 })).toMatchObject({ ok: false, message: expect.stringContaining("XLM") });
    expect(readiness({ ...ready, gate: { ok: false, error: "Wait.", retryAfterS: 30 } })).toEqual({ ok: false, message: "Wait.", retryAfterS: 30 });
  });
  it("tells Marta's story, and is honest when she is not picked", () => {
    expect(tell({ type: "auction", winners: ["ev", "workshop"] })?.text).toContain("Marta's EV charger and a workshop");
    expect(tell({ type: "auction", winners: ["boiler"] })?.title).toBe("Marta's offer was not needed");
    expect(tell({ type: "paid", payouts: [{ device: "ev", amount: "0.4351" }], token: "EURC", hash: "h" })?.title).toBe("Marta earns 0.4351 EURC");
    expect(tell({ type: "metered", device: "workshop", normalWh: 1n, usedWh: 0n, cause: "x" })).toBeNull();
  });
});

describe("read-only copy", () => {
  it("falls back to the deployment's public addresses without keys", () => {
    const pub = loadStellarPublic({ STELLAR_CONTRACT_ID: "" } as unknown as NodeJS.ProcessEnv);
    expect(pub).toMatchObject({ canRun: false, contractId: DEPLOYMENT.contractId, operator: DEPLOYMENT.operator, agents: DEPLOYMENT.agents });
  });
});

describe("why a household lost", () => {
  const money = (u: bigint) => `${Number(u) / 1e7} EURC`;
  const need = { kW: 12, capUnits: 49n };
  const ev = { agent: "ev", kW: 11, priceUnits: 44n };
  const boiler = { agent: "boiler", kW: 3, priceUnits: 9n };
  const award = (status: "filled" | "partially-filled") => ({ winners: [ev], coveredKW: 11, totalUnits: 44n, status, rejected: [] });
  it("names the budget, the winners and its own offer", () => {
    const text = explainLoss("boiler", need, [ev, boiler], award("partially-filled"), money);
    expect(text).toContain("it offered 3 kW for 0.09 EURC");
    expect(text).toContain("budget of 0.49 EURC");
    expect(text).toContain("ev (11 kW for 0.44 EURC)");
  });
  it("says when the need was covered more cheaply, or when it made no offer", () => {
    expect(explainLoss("boiler", need, [ev, boiler], award("filled"), money)).toContain("more cheaply");
    expect(explainLoss("boiler", need, [ev], award("filled"), money)).toContain("made no offer");
  });
});

describe("buyer view", () => {
  const winner = (account: string, savedWh: bigint, paid: bigint) => ({ account, pricePerKWh: 400_000n, committedWh: savedWh, savedWh, paid, delivered: true });
  const round = (id: bigint, state: "Open" | "Settled", winners: ReturnType<typeof winner>[]) => ({ id, token: "T", deposit: 0n, openedAt: 1n, deadline: 2n, state, replay: false, winners });
  it("totals settled rounds, hides accounts and links only stored receipts", () => {
    const v = summarise([round(1n, "Settled", [winner("GA", 10_000n, 4_000_000n)]), round(2n, "Settled", [winner("GA", 10_000n, 4_000_000n), winner("GB", 5_000n, 3_000_000n)]), round(3n, "Open", [winner("GB", 0n, 0n)])], new Set(["GA/2"]), "C", "EURC");
    expect(v).toMatchObject({ rounds: 2, savedKWh: 25, paid: "1.1000", perKWh: "0.0440", fromRound: "1", toRound: "2" });
    expect(v.rows.map((r) => [r.round, r.who, r.receipt !== null])).toEqual([["2", "Participant 1", true], ["2", "Participant 2", false], ["1", "Participant 1", false]]);
  });
});
