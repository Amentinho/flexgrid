"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { BuyerView } from "@/lib/stellar/buyer";
import { Labels } from "../ui";

/** STELLAR buyer view: what was paid and what was saved. */
export default function BuyerPage() {
  const [v, setView] = useState<BuyerView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/stellar/buyer", { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.error);
        setView(body);
      })
      .catch((e) => setProblem(e instanceof Error ? e.message : String(e)));
  }, []);
  const tile = (value: string, label: string) => (
    <section className="card tile">
      <div className="v">{value}</div>
      <div className="l">{label}</div>
    </section>
  );
  return (
    <main className="wrap" style={{ maxWidth: 760 }}>
      <h1>What the buyer got</h1>
      <Labels />
      <p className="muted">
        For an aggregator or retailer buying flexibility: energy saved, money paid and the proof behind each payment. Read from the rounds the contract keeps (the last 12; older ones are overwritten), so these are not
        all-time totals. Savings come from SIMULATED meters.
      </p>
      {problem && <p className="muted">{problem}</p>}
      {!v && !problem && <p className="muted">Reading the contract…</p>}
      {v && (
        <>
          <div className="tiles">
            {tile(`${v.savedKWh.toFixed(2)} kWh`, "saved (simulated)")}
            {tile(`${v.paid} ${v.tokenCode}`, "paid")}
            {tile(v.perKWh ? `${v.perKWh} ${v.tokenCode}` : "—", "average cost per kWh saved")}
          </div>
          <section className="card">
            <h2>{v.rounds ? `${v.rounds} settled rounds (${v.fromRound} to ${v.toRound})` : "No settled rounds yet"}</h2>
            {v.rows.length > 0 && (
              <table>
                <thead>
                  <tr>
                    <th>Round</th>
                    <th>Participant</th>
                    <th>Saved</th>
                    <th>Paid</th>
                    <th>Proof</th>
                  </tr>
                </thead>
                <tbody>
                  {v.rows.map((r) => (
                    <tr key={`${r.round}-${r.who}`}>
                      <td>
                        {r.round}
                        {r.replay ? " (replay)" : ""}
                      </td>
                      <td>{r.who}</td>
                      <td>{r.savedKWh.toFixed(2)} kWh</td>
                      <td>
                        {r.paid} {v.tokenCode}
                      </td>
                      <td>{r.receipt ? <Link href={r.receipt}>receipt</Link> : <span className="muted">no longer stored</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <p className="small muted">
            Replay rounds use a recorded grid day. Participant labels hide nothing from someone reading the chain: see Privacy in the README.{" "}
            <a href={`https://lab.stellar.org/r/testnet/contract/${v.contractId}`} target="_blank" rel="noreferrer">
              Contract on testnet
            </a>
          </p>
        </>
      )}
      <p className="small">
        <Link href="/stellar">← Back to the market</Link>
      </p>
    </main>
  );
}
