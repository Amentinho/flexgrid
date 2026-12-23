"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DemoStep } from "@/lib/stellar/demo";
import { adminHeaders, Labels } from "../ui";

interface State {
  ok: boolean;
  message?: string;
  retryAfterS?: number;
  lastReceipt: string | null;
}

/** STELLAR judge demo, built for a phone: one button, one story, no setup. */
export default function DemoPage() {
  const [state, setState] = useState<State | null>(null);
  const [steps, setSteps] = useState<DemoStep[]>([]);
  const [running, setRunning] = useState(false);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const end = useRef<HTMLDivElement>(null);

  const check = useCallback(async () => {
    try {
      const body = (await (await fetch("/api/stellar/demo", { cache: "no-store", headers: adminHeaders() })).json()) as State;
      setState(body);
      setWait(body.ok ? 0 : (body.retryAfterS ?? 0));
    } catch {
      setState({ ok: false, message: "No connection. Check your network and reload.", lastReceipt: null });
    }
  }, []);
  useEffect(() => void check(), [check]);
  // Count a cooldown down, then ask again.
  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => (wait === 1 ? check() : setWait(wait - 1)), 1000);
    return () => clearTimeout(id);
  }, [wait, check]);
  useEffect(() => {
    // Braces matter: scrollIntoView returns a promise in some browsers, and an effect may only return a cleanup.
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [steps.length, receipt, problem]);

  const run = async () => {
    setRunning(true);
    setSteps([]);
    setReceipt(null);
    setProblem(null);
    try {
      const res = await fetch("/api/stellar/demo", { method: "POST", headers: adminHeaders() });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error ?? "The demo could not start. Try again in a moment.");
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buffer = "";
      let finished = false;
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        buffer += dec.decode(chunk.value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop()!;
        for (const line of lines.filter(Boolean)) {
          const m = JSON.parse(line) as { step?: DemoStep; done?: boolean; receipt?: string | null; error?: string };
          if (m.step) setSteps((s) => [...s, m.step!]);
          if (m.error) throw new Error(m.error);
          if (m.done) {
            finished = true;
            setReceipt(m.receipt ?? null);
          }
        }
      }
      if (!finished) throw new Error("The connection dropped. The round carries on: check the recent rounds in a minute.");
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
      check();
    }
  };

  const blocked = state && !state.ok;
  return (
    <main className="wrap" style={{ maxWidth: 440 }}>
      <h1>Marta earns euros for pausing her EV at peak time</h1>
      <Labels />
      <p className="muted">
        Marta is a fictional household. You will watch one real transaction on Stellar testnet after another: the grid asks for less demand, her charger offers to pause, and she is paid for what it
        saved. The grid data is a real recorded day; the meter is simulated.
      </p>
      <button className="primary" style={{ fontSize: 17, padding: "14px 20px" }} onClick={run} disabled={running || !state || !!blocked}>
        {running ? "Running: under a minute…" : steps.length ? "Run it again" : "Run Marta's evening"}
      </button>
      {blocked && !running && (
        <p className="muted" role="status">
          {wait > 0 ? `A round ran moments ago. Ready again in ${wait} s.` : state.message}
        </p>
      )}
      <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }} aria-live="polite">
        {steps.map((s, i) => (
          <li key={i} className="card">
            <h2>
              {i + 1}. {s.title}
            </h2>
            <p style={{ margin: 0 }}>{s.text}</p>
            {s.link && (
              <a className="small" href={s.link.href} target="_blank" rel="noreferrer">
                {s.link.label}
              </a>
            )}
          </li>
        ))}
      </ol>
      {running && <p className="muted small">Waiting for Stellar to confirm…</p>}
      {problem && (
        <p className="card" role="alert">
          {problem}
        </p>
      )}
      {receipt && (
        <Link href={receipt}>
          <button className="primary" style={{ width: "100%" }}>
            See Marta&apos;s receipt →
          </button>
        </Link>
      )}
      {!receipt && !running && state?.lastReceipt && (
        <p className="small">
          <Link href={state.lastReceipt}>Marta&apos;s latest receipt →</Link>
        </p>
      )}
      <div ref={end} />
      <p className="small muted">
        This story uses fixed bidding rules, so it plays the same way every time. <Link href="/stellar">The market</Link> lets Claude write the offers when it is available.
      </p>
    </main>
  );
}
