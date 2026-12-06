"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Dashboard as View, DashboardAgent } from "@/lib/dashboard/load";
import type { RoundView } from "@/lib/dashboard/view";
import { PriceChart } from "./price-chart";
import { extractTxs } from "@/lib/dashboard/txs";
import { OWNER_EVENTS } from "@/lib/sim/devices";

const TZ = "Europe/Madrid";
const fmtTime = (iso: string, withDay = false) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", ...(withDay ? { weekday: "short" } : {}), timeZone: TZ }).format(new Date(iso));

function links(network: string) {
  const hs = `https://hashscan.io/${network}`;
  return {
    topic: (id: string) => `${hs}/topic/${id}`,
    token: (id: string) => `${hs}/token/${id}`,
    account: (id: string) => `${hs}/account/${id}`,
    tx: (id: string) => `${hs}/transaction/${id.replace(/\?scheduled$/, "")}`,
    schedule: (id: string) => `${hs}/schedule/${id}`,
    contract: (id: string) => `${hs}/contract/${id}`,
    // ENS's own Sepolia web apps don't list names on the current ENSv2 contracts yet: /ens/<name> reads them live
    // from the contracts, with every registry and resolver linked on Etherscan.
    ens: (name: string) => `/ens/${name}`,
    eth: (addr: string) => `https://sepolia.etherscan.io/address/${addr}`,
    etx: (hash: string) => `https://sepolia.etherscan.io/tx/${hash}`,
  };
}
type Links = ReturnType<typeof links>;

const short = (s: string, n = 6) => (s.length > n * 2 + 3 ? `${s.slice(0, n + 2)}…${s.slice(-n)}` : s);
const label = (ens: string) => ens.split(".")[0];
const eth = (wei: string) => (Number(wei) / 1e18).toFixed(6).replace(/0+$/, "").replace(/\.$/, "");

export function Dashboard() {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [log, setLog] = useState<string>("");
  // Bloxchain actions report next to their buttons, far below the round log.
  const [govLog, setGovLog] = useState<string>("");
  const say = (line: string) => {
    setLog((l) => l + line);
    setGovLog((l) => l + line);
  };
  const [running, setRunning] = useState(false);
  const [token, setToken] = useState("");
  const [needToken, setNeedToken] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // Set when the server runs a newer build than this page: reload as soon as nothing is in flight.
  const [stale, setStale] = useState(false);
  const [events, setEvents] = useState<string[]>([]);
  const logRef = useRef<HTMLPreElement>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      const build = res.headers.get("x-build-id");
      if (build && process.env.NEXT_PUBLIC_BUILD_ID && build !== process.env.NEXT_PUBLIC_BUILD_ID) setStale(true);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? res.statusText);
      setView(body);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    setToken(localStorage.getItem("flexgrid-admin-token") ?? "");
    refresh();
    const id = setInterval(refresh, 10_000);
    return () => clearInterval(id);
  }, [refresh]);

  useEffect(() => {
    if (stale && !running && !busy) window.location.reload();
  }, [stale, running, busy]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [log]);

  const headers = () => ({ "Content-Type": "application/json", ...(token ? { "x-admin-token": token } : {}) });
  const saveToken = (t: string) => {
    setToken(t);
    localStorage.setItem("flexgrid-admin-token", t);
  };

  async function runRound() {
    setRunning(true);
    setLog("Starting a round…\n");
    try {
      const res = await fetch("/api/round", { method: "POST", headers: headers(), body: JSON.stringify({ force: true, events }) });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        if (res.status === 401 || res.status === 403) setNeedToken(true);
        setLog((l) => l + `Not started: ${body.error ?? res.statusText}\n`);
        return;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        setLog((l) => l + dec.decode(value, { stream: true }));
        refresh();
      }
    } catch (e) {
      setLog((l) => l + `Connection lost: ${e instanceof Error ? e.message : e}\n`);
    } finally {
      setRunning(false);
      setEvents([]);
      setTimeout(refresh, 4000); // the mirror node lags consensus by a few seconds
    }
  }

  async function approve(a: View["pendingApprovals"][number]) {
    const id = a.schedule ?? `${a.contract}|${a.round}|${a.agent}`;
    setBusy(id);
    try {
      const body0 = a.schedule ? { schedule: a.schedule } : { contract: a.contract, round: a.round, agent: a.agent };
      const res = await fetch("/api/approve", { method: "POST", headers: headers(), body: JSON.stringify(body0) });
      const body = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403) setNeedToken(true);
      setLog((l) => l + (res.ok ? `Approved ${label(a.agent)}: payout released ${body.tx}\n` : `Approval for ${label(a.agent)} failed: ${body.error}\n`));
    } finally {
      setBusy(null);
      setTimeout(refresh, 4000);
    }
  }

  async function post(path: string, body: unknown) {
    const res = await fetch(path, { method: "POST", headers: headers(), body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403) setNeedToken(true);
    return { res, json };
  }

  async function approveReward(bloxTx: string) {
    setBusy(`reward:${bloxTx}`);
    say(`Signing approval of governed reward ${bloxTx} (owner signs, broadcaster submits on Sepolia, about 30 s)…\n`);
    try {
      const { res, json } = await post("/api/reward/approve", { bloxTx });
      say(res.ok ? `Reward ${bloxTx} to ${label(json.agent)} approved and paid: ${json.tx}\n` : `${res.status === 409 ? "Refused" : "Approval failed"} (reward ${bloxTx}): ${json.error}\n`);
    } finally {
      setBusy(null);
      setTimeout(refresh, 4000);
    }
  }

  async function guardTest(agent: string) {
    setBusy(`guard:${agent}`);
    say(`Grid agent tries to reward ${agent === "outsider" ? "an address outside the fleet" : agent}, which is not on the governed account's allowlist (about 30 s)…\n`);
    try {
      const { res, json } = await post("/api/reward/test", { agent });
      say(res.ok ? `Rejected on-chain by the Bloxchain account: ${json.reason}${json.tx ? `  ${json.tx}` : ""}. Logged to HCS.\n` : `Guard test: ${json.error}\n`);
    } finally {
      setBusy(null);
      setTimeout(refresh, 4000);
    }
  }

  async function readmit(agent: string) {
    setBusy(`readmit:${agent}`);
    setLog((l) => l + `Readmitting ${agent} (ENS on Sepolia + HCS log, about a minute)…\n`);
    try {
      const res = await fetch("/api/readmit", { method: "POST", headers: headers(), body: JSON.stringify({ agent }) });
      const body = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403) setNeedToken(true);
      setLog((l) => l + (res.ok ? (body.log ?? []).join("\n") + "\n" : `Readmit of ${agent} failed: ${body.error}\n`));
    } finally {
      setBusy(null);
      setTimeout(refresh, 4000);
    }
  }

  if (!view)
    return (
      <main className="wrap">
        <Header />
        <div className="card">{error ? <p>Could not load the market: {error}</p> : <p className="muted">Reading the market from Hedera, ENS and Red Eléctrica…</p>}</div>
      </main>
    );

  const L = links(view.config.network);
  const t = view.totals;

  return (
    <main className="wrap">
      <Header view={view} L={L} />

      <section className="tiles">
        <Tile v={String(t.rounds)} l="rounds on the public log" />
        <Tile v={`${t.kWhVerified} kWh`} l="load shifted, verified (simulated meter)" />
        <Tile v={`${t.paid} FLEX`} l="paid to agents (FLEX ≈ €1, test token)" />
        <Tile v={`${t.delivered} / ${t.failed}`} l="deliveries verified / failed" />
        <Tile v={`${t.forfeited} FLEX`} l="bonds forfeited as penalties" />
      </section>

      <section className="grid2">
        <div className="card">
          <div className="row spread">
            <h2>Spain day-ahead spot price, €/MWh</h2>
            {view.grid && <span className="badge">{view.grid.sources.prices === "live" ? "live · Red Eléctrica" : "recorded"}</span>}
          </div>
          {view.grid ? (
            <>
              <PriceChart prices={view.grid.prices} window={view.grid.plan} now={view.generatedAt} tz={TZ} />
              <p className="why">
                {view.grid.plan
                  ? `Grid agent's plan for the next round: ${view.grid.plan.kW} kW, ${fmtTime(view.grid.plan.start, true)}–${fmtTime(view.grid.plan.end)} Barcelona time, up to €${view.grid.plan.pricePerKWh}/kWh. ${view.grid.plan.why}`
                  : "Prices are flat in the next 24 h: the grid agent would not buy flexibility now."}
              </p>
              <p className="small muted">{view.grid.summary}</p>
            </>
          ) : (
            <p className="muted">Red Eléctrica data unavailable.</p>
          )}
        </div>

        <div className="card">
          <h2>Run the market</h2>
          <p className="small muted">
            One round: the grid agent posts a need, load agents bid, the cheapest set wins and locks a bond, a <b>simulated</b> meter checks delivery, and escrow pays or penalises. Every step is written to Hedera; agents update their ENS records.
          </p>
          {needToken && (
            <div className="row" style={{ marginBottom: 8 }}>
              <input type="password" placeholder="Admin token" value={token} onChange={(e) => saveToken(e.target.value)} aria-label="Admin token" />
              <span className="small muted">Writes need the admin token on the public site.</span>
            </div>
          )}
          <div style={{ margin: "8px 0" }}>
            <div className="small muted" style={{ marginBottom: 4 }}>Optional: make something happen during the delivery window (simulated owner events; an agent hit by one under-delivers and loses its bond).</div>
            <div className="row">
              {Object.entries(OWNER_EVENTS).map(([l, e]) => (
                <label key={l} className="small" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
                  <input type="checkbox" checked={events.includes(l)} disabled={running} onChange={(x) => setEvents((cur) => (x.target.checked ? [...cur, l] : cur.filter((c) => c !== l)))} />
                  {e.button}
                </label>
              ))}
            </div>
          </div>
          <div className="row">
            <button className="primary" onClick={runRound} disabled={running}>{running ? "Round running…" : "Run a round"}</button>
            <span className="small muted">takes 1–2 minutes</span>
          </div>
          {view.config.publicDemo && (
            <p className="small" style={{ margin: "8px 0 0" }}>
              <b>Open demo:</b> anyone can run a round (one every few minutes) and approve payouts. Every click makes real testnet transactions; they appear below with links as they happen.
            </p>
          )}
          {log && <pre ref={logRef} className="log mono">{log}</pre>}
          {log && <LiveTxs log={log} L={L} topic={view.config.topicId} />}

          {view.pendingApprovals.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <h2>Waiting for human approval</h2>
              <p className="small muted">Large payouts wait for a human: either in the escrow contract (released by the approver's call) or in a 2-of-2 vault (a Hedera scheduled transaction that executes when the approver signs).</p>
              <table>
                <tbody>
                  {view.pendingApprovals.map((a) => {
                    const id = a.schedule ?? `${a.contract}|${a.round}|${a.agent}`;
                    return (
                      <tr key={id}>
                        <td>{label(a.agent)}</td>
                        <td>{a.release} {a.amount} FLEX</td>
                        <td>
                          {a.schedule ? (
                            <a href={L.schedule(a.schedule)} target="_blank" rel="noreferrer">{a.schedule}</a>
                          ) : a.contract ? (
                            <a href={L.contract(a.contract)} target="_blank" rel="noreferrer">contract {a.contract}</a>
                          ) : null}
                        </td>
                        <td><button onClick={() => approve(a)} disabled={busy === id}>{busy === id ? "Signing…" : "Approve"}</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      <section className="card">
        <div className="row spread">
          <h2>Fleet {view.ens.parent && <span className="muted small">· discovered from ENS: <a href={L.ens(view.ens.parent)} target="_blank" rel="noreferrer">{view.ens.parent}</a></span>}</h2>
          <span className="badge">{view.ens.reachable ? `ENS fleet: ${view.ens.fleet.join(", ")}` : "ENS unreachable: showing configured fleet"}</span>
        </div>
        <div className="fleet">
          {view.agents.map((a) => <AgentCard key={a.label} a={a} L={L} onReadmit={readmit} busy={busy === `readmit:${a.label}`} />)}
        </div>
        <p className="small muted" style={{ marginTop: 10 }}>
          Each agent owns its subname. It can write exactly one record, <code>flexgrid.status</code>, on its own name, and updates it after every round it wins. Two failed deliveries in three awarded rounds and the market unregisters its name.
        </p>
      </section>

      {view.governed && <Governed g={view.governed} agents={view.agents.map((a) => a.label)} L={L} busy={busy} onApprove={approveReward} onTest={guardTest} log={govLog} topic={view.config.topicId} />}

      <section className="card">
        <div className="row spread">
          <h2>Rounds</h2>
          <span className="small muted">newest first · rebuilt from the <a href={L.topic(view.config.topicId)} target="_blank" rel="noreferrer">HCS audit log</a></span>
        </div>
        {view.rounds.map((r, i) => <Round key={r.round} r={r} L={L} open={i === 0} />)}
      </section>

      <section className="card small muted">
        <div className="row">
          {view.accounts.map((a) => (
            <span key={a.account}>
              {a.label}: <a href={L.account(a.account)} target="_blank" rel="noreferrer">{a.account}</a> {a.balance && `· ${a.balance} FLEX`}
            </span>
          ))}
        </div>
        <p style={{ marginBottom: 0 }}>
          Delivery is <b>SIMULATED</b>: there is no real hardware. Each device is a seeded minute-by-minute model (EV owner leaving early, room cooling toward the real Barcelona temperature, showers emptying the hot-water tank, rush jobs in the workshop). Grid prices, demand and weather are real. FLEX is a Hedera testnet token with no real value. Updated {fmtTime(view.generatedAt)} Barcelona time.
        </p>
      </section>
    </main>
  );
}

/** Every transaction in the streamed log, newest last, each linked to its explorer. */
function LiveTxs({ log, L, topic }: { log: string; L: Links; topic: string }) {
  const txs = extractTxs(log);
  if (!txs.length) return null;
  return (
    <div style={{ marginTop: 10 }}>
      <h3 style={{ margin: "0 0 4px" }}>Transactions, live ({txs.length})</h3>
      <table className="small">
        <tbody>
          {txs.map((t) => (
            <tr key={t.id}>
              <td><span className="badge">{t.chain === "Hedera" ? "Hedera" : "Sepolia"}</span></td>
              <td>{t.what}</td>
              <td className="mono"><a href={t.chain === "Hedera" ? L.tx(t.id) : L.etx(t.id)} target="_blank" rel="noreferrer">{short(t.id, 8)} ↗</a></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small muted" style={{ margin: "4px 0 0" }}>
        Plus one Hedera consensus message per step on the <a href={L.topic(topic)} target="_blank" rel="noreferrer">audit topic</a>.
      </p>
    </div>
  );
}

function Header({ view, L }: { view?: View; L?: Links }) {
  return (
    <header className="row spread">
      <div>
        <h1>FLEXGRID</h1>
        <div className="muted">AI agents sell energy flexibility to the grid in Spain. Paid on Hedera only when delivery is verified; named with ENS.</div>
      </div>
      <div className="row">
        <span className="badge sim" title="No real hardware: device delivery is simulated">⚠ meter SIMULATED</span>
        {view && L && (
          <>
            <a className="badge" href={L.topic(view.config.topicId)} target="_blank" rel="noreferrer">HCS log {view.config.topicId}</a>
            <a className="badge" href={L.token(view.config.tokenId)} target="_blank" rel="noreferrer">FLEX {view.config.tokenId}</a>
            {view.config.escrowContract && <a className="badge" href={L.contract(view.config.escrowContract)} target="_blank" rel="noreferrer" title="Smart contract that holds bonds and payments and decides payouts">Escrow contract {view.config.escrowContract}</a>}
            {view.config.ensParent && <a className="badge" href={L.ens(view.config.ensParent)} target="_blank" rel="noreferrer" title="Live ENS read from the ENSv2 contracts on Sepolia">ENS {view.config.ensParent}</a>}
            <a className="badge" href="https://github.com/Amentinho/flexgrid/issues/new?template=feedback.yml" target="_blank" rel="noreferrer" title="Tried it? Tell us what worked and what didn't (public GitHub issue form)">Give feedback</a>
          </>
        )}
      </div>
    </header>
  );
}

function Tile({ v, l }: { v: string; l: string }) {
  return (
    <div className="card tile">
      <div className="v">{v}</div>
      <div className="l">{l}</div>
    </div>
  );
}

function History({ h }: { h: boolean[] }) {
  const last = h.slice(-6);
  if (!last.length) return <span className="muted">no awards yet</span>;
  return (
    <span className="dots" aria-label={last.map((ok) => (ok ? "delivered" : "failed")).join(", ")}>
      {last.map((ok, i) => <span key={i} className={`dot ${ok ? "ok" : "fail"}`} title={ok ? "delivered" : "failed"} />)}
    </span>
  );
}

function AgentCard({ a, L, onReadmit, busy }: { a: DashboardAgent; L: Links; onReadmit: (label: string) => void; busy: boolean }) {
  const out = a.pruned || (!!a.ensName && !a.inEnsFleet);
  return (
    <div className={`card agent ${a.pruned ? "pruned" : ""}`}>
      <div className="row spread">
        <h3>{a.title}</h3>
        {a.pruned ? <span className="badge bad">✕ pruned</span> : <span className="badge good">✓ active</span>}
      </div>
      <div className="small">
        {a.ensName && (a.inEnsFleet ? <a href={L.ens(a.ensName)} target="_blank" rel="noreferrer">{a.ensName}</a> : <span className="muted"><s>{a.ensName}</s> (unregistered)</span>)}
      </div>
      <dl className="kv">
        <dt>owner</dt><dd>{a.owner}</dd>
        {a.mandate && (<><dt>mandate</dt><dd>{a.mandate}</dd></>)}
        <dt>record</dt><dd><History h={a.history} /></dd>
        {a.status && (<><dt>says (ENS)</dt><dd>{a.status}</dd></>)}
        {a.hederaAccount && (<><dt>Hedera</dt><dd><a href={L.account(a.hederaAccount)} target="_blank" rel="noreferrer">{a.hederaAccount}</a>{a.balance && ` · ${a.balance} FLEX`}</dd></>)}
        {a.evmAddress && (<><dt>address</dt><dd><a className="mono" href={L.eth(a.evmAddress)} target="_blank" rel="noreferrer">{short(a.evmAddress)}</a></dd></>)}
      </dl>
      {out && (
        <div className="row" style={{ marginTop: 10 }}>
          <button onClick={() => onReadmit(a.label)} disabled={busy}>{busy ? "Readmitting…" : "Readmit"}</button>
          <span className="small muted">re-issues its ENS name, history starts afresh</span>
        </div>
      )}
    </div>
  );
}

function Governed({ g, agents, L, busy, onApprove, onTest, log, topic }: { g: NonNullable<View["governed"]>; agents: string[]; L: Links; busy: string | null; onApprove: (bloxTx: string) => void; onTest: (agent: string) => void; log: string; topic: string }) {
  const outside = g.allowlist ? agents.filter((a) => !g.allowlist!.includes(a)) : [];
  return (
    <section className="card">
      <div className="row spread">
        <h2>Governed payouts <span className="muted small">· Bloxchain account on Sepolia</span></h2>
        <a className="small" href={L.eth(g.account)} target="_blank" rel="noreferrer">{short(g.account)}</a>
      </div>
      <p className="small muted">
        After each verified delivery the grid agent asks the grid&apos;s governed account for a reward. The account only lets it pay agents on its allowlist, which mirrors the ENS fleet; anything else is refused by the contract. Every payout then waits for a human approval signature.
      </p>
      <dl className="kv">
        <dt>allowlist</dt>
        <dd>{g.allowlist ? (g.allowlist.length ? g.allowlist.map((a) => <span key={a} className="badge good" style={{ marginRight: 4 }}>{a}</span>) : "nobody") : "unreadable"}</dd>
        {g.balanceEth && (<><dt>budget</dt><dd>{Number(g.balanceEth).toFixed(4)} Sepolia ETH</dd></>)}
        <dt>roles</dt>
        <dd>
          grid agent requests · owner {g.owner && <a className="mono" href={L.eth(g.owner)} target="_blank" rel="noreferrer">{short(g.owner, 4)}</a>} approves · recovery {g.recovery && <a className="mono" href={L.eth(g.recovery)} target="_blank" rel="noreferrer">{short(g.recovery, 4)}</a>}
          {g.timeLockDays !== undefined && <> · time lock {g.timeLockDays} day{g.timeLockDays === 1 ? "" : "s"}</>}
        </dd>
      </dl>

      {g.pending.length > 0 && (
        <table style={{ marginTop: 10 }}>
          <thead><tr><th>Waiting for approval</th><th>Reward</th><th>Round</th><th></th></tr></thead>
          <tbody>
            {g.pending.map((p) => (
              <tr key={p.bloxTx}>
                <td>{label(p.agent)}</td>
                <td>{eth(p.wei)} ETH {p.tx && <a href={L.etx(p.tx)} target="_blank" rel="noreferrer">request</a>}</td>
                <td className="mono">{p.round}</td>
                <td>
                  {g.allowlist && !g.allowlist.includes(label(p.agent)) ? (
                    <span className="row">
                      <span className="badge bad" title="Pruned agents leave the allowlist; the account will not pay them until they are readmitted">blocked: {label(p.agent)} pruned</span>
                      <button onClick={() => onApprove(p.bloxTx)} disabled={busy === `reward:${p.bloxTx}`}>{busy === `reward:${p.bloxTx}` ? "Checking…" : "Try to approve"}</button>
                    </span>
                  ) : (
                    <button onClick={() => onApprove(p.bloxTx)} disabled={busy === `reward:${p.bloxTx}`}>{busy === `reward:${p.bloxTx}` ? "Signing…" : "Approve"}</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="row" style={{ marginTop: 10 }}>
        <span className="small muted">Not on the allowlist:</span>
        {[...outside, "outsider"].map((a) => (
          <button key={a} onClick={() => onTest(a)} disabled={busy === `guard:${a}`}>
            {busy === `guard:${a}` ? "Trying…" : a === "outsider" ? "Try to pay an address outside the fleet" : `Try to pay ${a} (pruned)`}
          </button>
        ))}
        <span className="small muted">the contract should refuse; the reverted Sepolia tx appears below</span>
      </div>

      {log && <pre className="log mono" style={{ marginTop: 10 }}>{log}</pre>}
      {log && <LiveTxs log={log} L={L} topic={topic} />}

      {g.recent.length > 0 && (
        <details className="small" style={{ marginTop: 10 }} open>
          <summary>Recent reward decisions</summary>
          <table>
            <tbody>
              {g.recent.map((r, i) => (
                <tr key={i}>
                  <td>{label(r.agent)}</td>
                  <td>{r.state === "rejected" ? <span className="badge bad">✕ rejected by contract</span> : r.state === "approved" ? <span className="badge good">✓ paid</span> : <span className="badge sim">waiting</span>}</td>
                  <td>{eth(r.wei)} ETH</td>
                  <td className="muted">{r.reason ?? r.round}</td>
                  <td>{r.tx && <a href={L.etx(r.tx)} target="_blank" rel="noreferrer">tx</a>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}

const statusBadge: Record<RoundView["status"], string> = {
  settled: "badge good",
  "awaiting approval": "badge sim",
  unfilled: "badge",
  bidding: "badge",
  delivering: "badge",
};

function Round({ r, L, open }: { r: RoundView; L: Links; open: boolean }) {
  const n = r.need;
  return (
    <details className="round" open={open}>
      <summary>
        <b>{fmtTime(r.at, true)}</b>
        {n && <span>need {n.kW} kW · {fmtTime(n.start)}–{fmtTime(n.end)} · cap {n.cap} FLEX</span>}
        {r.award && <span className="muted">→ {r.award.coveredKW} kW for {r.award.total} FLEX</span>}
        <span className={statusBadge[r.status]}>{r.status}</span>
        {r.outcomes.some((o) => o.penalty) && <span className="badge bad">penalty</span>}
        {r.outcomes.some((o) => o.pruned) && <span className="badge bad">prune</span>}
      </summary>
      {n?.signal && <p className="why">Signal: {n.signal}</p>}
      {n?.why && <p className="why">{n.why}</p>}
      {r.seed && (
        <p className="small muted">
          Simulated meter randomness:{" "}
          {r.seed.source === "hedera-prng" && r.seed.tx ? (
            <>Hedera PRNG drew {r.seed.value} after the bids were locked (<a href={L.tx(r.seed.tx)} target="_blank" rel="noreferrer">tx</a>)</>
          ) : (
            <>configured seed {r.seed.value}</>
          )}
          {r.seed.events?.length ? <> · visitor events: {r.seed.events.map((l) => OWNER_EVENTS[l]?.button ?? l).join(", ")}</> : null}
        </p>
      )}

      <table>
        <thead><tr><th>Agent</th><th>Bid</th><th>Decided by</th><th>Guardrails</th><th>Why</th></tr></thead>
        <tbody>
          {r.bids.map((b) => (
            <tr key={b.agent}>
              <td>{label(b.agent)}</td>
              <td>{b.kW > 0 ? `${b.kW} kW for ${b.price} FLEX` : "no bid"}</td>
              <td>{b.decidedBy === "llm" ? `Claude${b.model ? ` (${b.model})` : ""}` : "rule-based fallback"}</td>
              <td>{b.guardrails.map((g) => `${g.rule}: ${g.from} → ${g.to}`).join("; ") || "—"}</td>
              <td className="muted">{b.why ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {r.outcomes.length > 0 && (
        <table style={{ marginTop: 8 }}>
          <thead><tr><th>Winner</th><th>Committed</th><th>Simulated meter</th><th>Verdict</th><th>Money</th></tr></thead>
          <tbody>
            {r.outcomes.map((o) => {
              const required = o.approvals.find((a) => a.state === "required");
              const approved = o.approvals.find((a) => a.state === "approved");
              return (
                <tr key={o.agent}>
                  <td>{label(o.agent)}</td>
                  <td>{o.kW} kW · {o.price} FLEX</td>
                  <td>{o.reading ? <>{o.verify ? `${o.verify.deliveredKWh}/${o.verify.committedKWh} kWh` : ""} <span className="muted">· {o.reading.cause ?? "profile"}</span></> : "—"}</td>
                  <td>{o.verify ? (o.verify.ok ? <span className="badge good">✓ verified</span> : <span className="badge bad">✕ failed</span>) : "…"}{o.pruned && <span className="badge bad" style={{ marginLeft: 4 }}>pruned</span>}</td>
                  <td>
                    {o.settle && <>paid {o.settle.paid} + bond back {o.settle.bondReturned} · <a href={L.tx(o.settle.tx)} target="_blank" rel="noreferrer">tx</a></>}
                    {o.penalty && <>bond {o.penalty.bondForfeited} forfeited, {o.penalty.refunded} refunded to grid · <a href={L.tx(o.penalty.tx)} target="_blank" rel="noreferrer">tx</a></>}
                    {!o.settle && !o.penalty && required && !approved && <>held in vault, waiting for approval · <a href={L.schedule(required.schedule ?? "")} target="_blank" rel="noreferrer">schedule</a></>}
                    {(() => {
                      const paid = o.rewards.find((x) => x.state === "approved");
                      const asked = o.rewards.find((x) => x.state === "requested");
                      const no = o.rewards.find((x) => x.state === "rejected");
                      const w = paid ?? asked ?? no;
                      if (!w) return null;
                      const tx = (paid ?? asked)?.tx;
                      return (
                        <div className="muted">
                          Bloxchain reward {eth(w.wei)} ETH: {paid ? "approved and paid" : asked ? "waiting for approval" : `rejected (${no?.reason})`}
                          {tx && <> · <a href={L.etx(tx)} target="_blank" rel="noreferrer">tx</a></>}
                        </div>
                      );
                    })()}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </details>
  );
}
