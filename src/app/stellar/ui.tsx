"use client";

/** Shared pieces of the STELLAR screens: labels, state polling and the streaming round runner. */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { READ_ONLY } from "@/lib/stellar/config";
import type { RoundRow, StellarView } from "@/lib/stellar/view";

export const WALLET_KEY = "flexgrid-stellar-wallet";

export function Labels() {
  return (
    <div className="row">
      <span className="badge">Stellar testnet</span>
      <span className="badge sim">SIMULATED meters</span>
      <span className="badge sim">Demo server holds the meter keys</span>
    </div>
  );
}

export function useStellar(wallet: string | null) {
  const [view, setView] = useState<StellarView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/stellar/state${wallet ? `?wallet=${wallet}` : ""}`, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setView(body);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [wallet]);
  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 15_000);
    return () => clearInterval(id);
  }, [refresh]);
  return { view, error, refresh };
}

export const adminHeaders = (): Record<string, string> => {
  const token = typeof window === "undefined" ? null : localStorage.getItem("flexgrid-admin-token");
  return token ? { "x-admin-token": token } : {};
};

export function RunRound({ home, onDone, replay, readOnly }: { home: string | null; onDone: () => void; replay?: boolean; readOnly?: boolean }) {
  const [log, setLog] = useState("");
  const [running, setRunning] = useState(false);
  const run = async () => {
    setRunning(true);
    setLog("");
    try {
      const res = await fetch("/api/stellar/round", { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ ...(home ? { home } : {}), ...(replay ? { replay } : {}) }) });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error ?? res.statusText);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) setLog((l) => l + dec.decode(chunk.value, { stream: true }));
    } catch (e) {
      setLog((l) => `${l}${e instanceof Error ? e.message : String(e)}\n`);
    } finally {
      setRunning(false);
      onDone();
    }
  };
  return (
    <div>
      {readOnly && <p className="small muted">{READ_ONLY}</p>}
      <button className="primary" onClick={run} disabled={running || readOnly}>
        {running ? (replay ? "Replaying (about two minutes)…" : "Running (about a minute)…") : replay ? "Replay this day" : "Run a round"}
      </button>
      {log && (
        <pre className="log mono">
          {log.split(/(https:\/\/\S+)/).map((part, i) =>
            part.startsWith("https://") ? (
              <a key={i} href={part} target="_blank" rel="noreferrer">
                transaction
              </a>
            ) : (
              part
            ),
          )}
        </pre>
      )}
    </div>
  );
}

export function Rounds({ rounds, tokenCode, empty, only }: { rounds: RoundRow[]; tokenCode: string; empty: string; only?: string }) {
  if (!rounds.length) return <p className="muted">{empty}</p>;
  return (
    <>
      {rounds.map((r) => (
        <div key={r.id} style={{ borderTop: "1px solid var(--grid)", padding: "8px 0" }}>
          <div className="row spread small">
            <span className="muted">{new Date(r.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span>
            {r.replay && <span className="badge sim">Replay: real grid data, simulated meters</span>}
            <span className={`badge ${r.state === "Settled" ? "good" : ""}`}>{r.state}</span>
          </div>
          {r.winners.filter((w) => !only || w.who === only).map((w, i) => (
            <div key={i} className="row spread" style={{ flexWrap: "nowrap", alignItems: "baseline" }}>
              <span>
                <strong>{w.who}</strong> <span className="muted small">{r.state === "Settled" ? `saved ${w.savedKWh}` : "offered"} of {w.committedKWh} kWh at {w.pricePerKWh}</span>
                {r.state === "Settled" && (
                  <>
                    {" "}
                    <Link className="small" href={`/stellar/receipt/${w.account}/${r.id}`}>
                      receipt
                    </Link>
                  </>
                )}
              </span>
              <span style={{ whiteSpace: "nowrap" }}>{r.state === "Settled" ? `${w.paid} ${tokenCode}${w.unpaid ? " (waiting)" : ""}` : "—"}</span>
            </div>
          ))}
        </div>
      ))}
    </>
  );
}
