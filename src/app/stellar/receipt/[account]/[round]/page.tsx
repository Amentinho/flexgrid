"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { verifyReading } from "@/lib/stellar/meter";
import { DEVICE_NAMES, type ReceiptView } from "@/lib/stellar/receipt";
import { Labels } from "../../../ui";

const kWh = (wh: string) => `${(Number(wh) / 1000).toFixed(3)} kWh`;

/** The signature is checked here, in the visitor's browser, over the figures shown above. */
const signatureHolds = (r: ReceiptView) =>
  verifyReading(
    Buffer.from(r.meterKey, "hex"),
    { contractId: r.contractId, round: BigInt(r.round), account: r.account, device: r.device, normalWh: BigInt(r.normalWh), usedWh: BigInt(r.usedWh) },
    Buffer.from(r.signature, "hex"),
  );

export default function ReceiptPage() {
  const { account, round } = useParams<{ account: string; round: string }>();
  const [r, setReceipt] = useState<ReceiptView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    fetch(`/api/stellar/receipt?account=${account}&round=${round}`, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.error);
        setReceipt(body);
      })
      .catch((e) => setProblem(e instanceof Error ? e.message : String(e)));
  }, [account, round]);

  const capped = r && BigInt(r.savedWh) > BigInt(r.committedWh);
  return (
    <main className="wrap" style={{ maxWidth: 480 }}>
      <h1>Savings receipt</h1>
      <Labels />
      {problem && <p className="muted">{problem}</p>}
      {!r && !problem && <p className="muted">Reading the contract…</p>}
      {r && (
        <>
          <section className="card tile">
            <div className="l">
              {DEVICE_NAMES[r.device] ?? r.device} · round {r.round} · {new Date(r.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}
            </div>
            <div className="v">
              {r.paid} {r.tokenCode}
            </div>
            <div className="l">{r.delivered ? "Paid to this account. Testnet money with no value." : "Owed: the payment could not be delivered yet."}</div>
            {r.replay && <span className="badge sim">Replay: real grid data, simulated meters</span>}
          </section>
          <section className="card">
            <dl className="kv" style={{ fontSize: 14 }}>
              <dt>Normal use</dt>
              <dd>{kWh(r.normalWh)}</dd>
              <dt>Use during the event</dt>
              <dd>{kWh(r.usedWh)}</dd>
              <dt>Saved</dt>
              <dd>
                <strong>{kWh(r.savedWh)}</strong>
              </dd>
              <dt>Price</dt>
              <dd>
                {r.pricePerKWh} {r.tokenCode} per kWh
              </dd>
              <dt>Calculation</dt>
              <dd>
                {(Number(capped ? r.committedWh : r.savedWh) / 1000).toFixed(3)} kWh × {r.pricePerKWh} = {r.paid} {r.tokenCode}
                {capped ? ` (paid up to the ${kWh(r.committedWh)} offered)` : ""}
              </dd>
              <dt>Meter signature</dt>
              <dd>{signatureHolds(r) ? <span className="badge good">✓ Valid, checked in your browser</span> : <span className="badge bad">✕ Does not match</span>}</dd>
              <dt>Proof</dt>
              <dd>
                <a href={r.settlement ? `https://stellar.expert/explorer/testnet/tx/${r.settlement}` : `https://stellar.expert/explorer/testnet/contract/${r.contractId}`} target="_blank" rel="noreferrer">
                  {r.settlement ? "Settlement transaction" : "Contract (transaction no longer listed)"}
                </a>
              </dd>
            </dl>
          </section>
          <section className="card">
            <h2>How “normal use” is calculated</h2>
            <p className="small">
              It is what the simulator says this device would have drawn during the event window if nothing had been asked of it: its usual power
              {r.usual ? ` (${r.usual.kW} kW)` : ""} for the length of the window{r.usual ? `, give or take ${r.usual.noisePercent}%` : ""}. It is a model, not a measured history of this home.
            </p>
            <h2>What the signature shows</h2>
            <p className="small">
              The contract paid only after checking that this device&apos;s registered meter key signed these two figures for this round. It does not show that the figures are true: the meter is
              simulated, and the demo server holds its key.
            </p>
            <details>
              <summary className="small muted">Technical details</summary>
              <p className="mono" style={{ overflowWrap: "anywhere" }}>
                account {r.account}
                <br />
                meter key {r.meterKey}
                <br />
                signature {r.signature}
              </p>
            </details>
          </section>
        </>
      )}
      <p className="small">
        <Link href="/stellar">← Back to the market</Link>
      </p>
    </main>
  );
}
