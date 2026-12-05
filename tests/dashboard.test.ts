import { describe, expect, it } from "vitest";
import type { FlexEvent } from "@/lib/hcs/events";
import type { LoggedEvent } from "@/lib/hcs/mirror";
import { buildRounds, consensusToIso, marketTotals } from "@/lib/dashboard/view";
import { authorizeAdmin } from "@/lib/dashboard/admin";
import { guardGate, roundGate } from "@/lib/dashboard/public";

let seq = 0;
const at = (e: FlexEvent, ts = "1900000000.000000001"): LoggedEvent => ({ seq: ++seq, consensusTimestamp: ts, event: e });
const ev = "ev.flexgrid.eth";
const ws = "workshop.flexgrid.eth";

const round = (r: string, opts: { wsOk?: boolean; vault?: boolean } = {}): LoggedEvent[] => [
  at({ v: 1, round: r, t: "need", agent: "grid.flexgrid.eth", kW: 20, start: "2030-01-15T18:00:00.000Z", end: "2030-01-15T19:00:00.000Z", cap: "2.00", signal: "ES spot" }),
  at({ v: 1, round: r, t: "bid", agent: ev, kW: 11, price: "0.44", decidedBy: "fallback" }),
  at({ v: 1, round: r, t: "guardrail", agent: ev, rule: "mandate-max-kw", from: "15", to: "11" }),
  at({ v: 1, round: r, t: "bid", agent: ws, kW: 12, price: "0.72", decidedBy: "llm", model: "m" }),
  at({ v: 1, round: r, t: "award", winners: [{ agent: ev, kW: 11, price: "0.44" }, { agent: ws, kW: 12, price: "0.72" }], coveredKW: 23, total: "1.16", status: "filled" }),
  at({ v: 1, round: r, t: "reading", agent: ev, source: "simulated-meter", beforeKWh: 11, afterKWh: 0.2, cause: "charger paused" }),
  at({ v: 1, round: r, t: "verify", agent: ev, committedKWh: 11, deliveredKWh: 10.8, ok: true }),
  at({ v: 1, round: r, t: "settle", agent: ev, paid: "0.44", bondReturned: "0.05", tx: "0.0.1@1.1" }),
  at({ v: 1, round: r, t: "verify", agent: ws, committedKWh: 12, deliveredKWh: opts.wsOk ? 12 : 3, ok: !!opts.wsOk }),
  ...(opts.vault
    ? [at({ v: 1, round: r, t: "approval", agent: ws, amount: "0.80", state: "required", schedule: "0.0.9", release: "settle" })]
    : opts.wsOk
      ? [at({ v: 1, round: r, t: "settle", agent: ws, paid: "0.72", bondReturned: "0.08", tx: "0.0.1@1.2" })]
      : [at({ v: 1, round: r, t: "penalty", agent: ws, bondForfeited: "0.08", refunded: "0.72", tx: "0.0.1@1.3", failures: 2 }), at({ v: 1, round: r, t: "prune", agent: ws, failures: 2 })]),
];

describe("dashboard view from the HCS log", () => {
  it("groups events into rounds, newest first, with bids, guardrails and outcomes", () => {
    const rounds = buildRounds([...round("r1", { wsOk: true }), ...round("r2")]);
    expect(rounds.map((r) => r.round)).toEqual(["r2", "r1"]);
    const r2 = rounds[0];
    expect(r2.need?.kW).toBe(20);
    expect(r2.bids.find((b) => b.agent === ev)?.guardrails.map((g) => g.rule)).toEqual(["mandate-max-kw"]);
    const w = r2.outcomes.find((o) => o.agent === ws)!;
    expect(w.kW).toBe(12);
    expect(w.verify?.ok).toBe(false);
    expect(w.penalty?.bondForfeited).toBe("0.08");
    expect(w.pruned?.failures).toBe(2);
    expect(r2.status).toBe("settled");
  });

  it("marks rounds that wait for the approver, and unfilled rounds", () => {
    expect(buildRounds(round("r3", { vault: true }))[0].status).toBe("awaiting approval");
    const unfilled = buildRounds([at({ v: 1, round: "r4", t: "award", winners: [], coveredKW: 0, total: "0.00", status: "unfilled" })]);
    expect(unfilled[0].status).toBe("unfilled");
  });

  it("totals what was paid, forfeited and verified", () => {
    const t = marketTotals([...round("r1", { wsOk: true }), ...round("r2")]);
    expect(t).toMatchObject({ rounds: 2, paid: 1.6, forfeited: 0.08, delivered: 3, failed: 1 });
    expect(t.kWhVerified).toBe(33.6);
    expect(consensusToIso("1900000000.123")).toBe("2030-03-17T17:46:40.000Z");
  });
});

describe("admin access", () => {
  const req = (url: string, token?: string) => ({ url, headers: new Headers(token ? { "x-admin-token": token } : {}) });

  it("allows localhost in development without a token", () => {
    expect(authorizeAdmin(req("http://localhost:3000/api/round"), { NODE_ENV: "development" } as NodeJS.ProcessEnv).ok).toBe(true);
  });

  it("on a public deployment needs the exact token, and is read-only without one configured", () => {
    const prod = { NODE_ENV: "production", ADMIN_TOKEN: "s3cret-token" } as NodeJS.ProcessEnv;
    expect(authorizeAdmin(req("https://flexgrid.example/api/round"), prod).ok).toBe(false);
    expect(authorizeAdmin(req("https://flexgrid.example/api/round", "wrong"), prod).ok).toBe(false);
    expect(authorizeAdmin(req("https://flexgrid.example/api/round", "s3cret-token"), prod).ok).toBe(true);
    // localhost in production is not a bypass
    expect(authorizeAdmin(req("http://localhost:3000/api/round"), prod).ok).toBe(false);
    const ro = authorizeAdmin(req("https://flexgrid.example/api/round", "x"), { NODE_ENV: "production" } as NodeJS.ProcessEnv);
    expect(ro).toMatchObject({ ok: false, status: 403 });
  });
});

describe("readmit in the dashboard view", () => {
  it("is not shown as a round and not counted as one", () => {
    const log = [...round("r5"), at({ v: 1, round: "readmit-9", t: "readmit", agent: ws })];
    expect(buildRounds(log).map((r) => r.round)).toEqual(["r5"]);
    expect(marketTotals(log).rounds).toBe(1);
  });
});

describe("governed rewards in the dashboard view", () => {
  const acct = "0x202dbA086191EB7e91D422f17Ea3c15C185404B5";
  it("attaches reward events to the agent's outcome in that round", () => {
    const log = [
      ...round("r6", { wsOk: true }),
      at({ v: 1, round: "r6", t: "reward", agent: ev, state: "requested", wei: "108000000000000", account: acct, bloxTx: "16" }),
      at({ v: 1, round: "r6", t: "reward", agent: ev, state: "approved", wei: "108000000000000", account: acct, bloxTx: "16", tx: "0xabc" }),
    ];
    const r = buildRounds(log)[0];
    const outcome = r.outcomes.find((o) => o.agent === ev)!;
    expect(outcome.rewards.map((x) => x.state)).toEqual(["requested", "approved"]);
    expect(r.outcomes.find((o) => o.agent === ws)!.rewards).toEqual([]);
  });

  it("does not show a guard test as a round", () => {
    const log = [...round("r7"), at({ v: 1, round: "guard-test-1", t: "reward", agent: ws, state: "rejected", wei: "1", account: acct, reason: "TargetNotWhitelisted" })];
    expect(buildRounds(log).map((r) => r.round)).toEqual(["r7"]);
    expect(marketTotals(log).rounds).toBe(1);
  });
});

describe("open demo (PUBLIC_DEMO=on)", () => {
  const req = (token?: string) => ({ url: "https://flexgrid.example/api/round", headers: new Headers(token ? { "x-admin-token": token } : {}) });
  const env = { NODE_ENV: "production", ADMIN_TOKEN: "s3cret-token", PUBLIC_DEMO: "on" } as NodeJS.ProcessEnv;

  it("lets anyone in as a public caller, and the admin token still skips the limits", () => {
    expect(authorizeAdmin(req(), env)).toEqual({ ok: true, public: true });
    expect(authorizeAdmin(req("wrong"), env)).toEqual({ ok: true, public: true });
    expect(authorizeAdmin(req("s3cret-token"), env)).toEqual({ ok: true });
    expect(authorizeAdmin(req(), { NODE_ENV: "production", PUBLIC_DEMO: "on" } as NodeJS.ProcessEnv)).toEqual({ ok: true, public: true });
  });

  it("spaces rounds out and caps them per day", () => {
    const l = { roundCooldownS: 180, roundsPerDay: 3, guardCooldownS: 120 };
    const now = 1_000_000_000_000;
    expect(roundGate([], now, l).ok).toBe(true);
    const soon = roundGate([now - 60_000], now, l);
    expect(soon).toMatchObject({ ok: false, retryAfterS: 120 });
    expect(roundGate([now - 200_000], now, l).ok).toBe(true);
    const full = roundGate([now - 3_600_000, now - 7_200_000, now - 10_800_000], now, l);
    expect(full.ok).toBe(false);
    // the oldest of the three leaves the 24 h window first
    expect(full.ok === false && full.retryAfterS).toBe(86_400 - 10_800);
    expect(roundGate([now - 90_000_000, now - 7_200_000, now - 10_800_000], now, l).ok).toBe(true);
  });

  it("spaces guard tests out", () => {
    const l = { roundCooldownS: 180, roundsPerDay: 3, guardCooldownS: 120 };
    expect(guardGate([1_000_000 - 30_000], 1_000_000, l)).toMatchObject({ ok: false, retryAfterS: 90 });
    expect(guardGate([1_000_000 - 130_000], 1_000_000, l).ok).toBe(true);
  });
});
