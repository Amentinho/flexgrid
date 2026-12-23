"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Labels, Rounds, RunRound, useStellar, WALLET_KEY } from "./ui";

/** STELLAR market screen. Separate from the Hedera dashboard at "/". */
export default function StellarPage() {
  const [wallet, setWallet] = useState<string | null>(null);
  useEffect(() => setWallet(localStorage.getItem(WALLET_KEY)), []);
  const { view, error, refresh } = useStellar(wallet);
  return (
    <main className="wrap" style={{ maxWidth: 760 }}>
      <div className="row spread">
        <h1>FLEXGRID on Stellar</h1>
        <Labels />
      </div>
      <p className="muted">
        Device agents bid to shed load. The FlexEscrow contract holds the deposit, each device's meter signs its readings, the contract checks the signatures and pays kWh × price in {view?.tokenCode ?? "EURC"}. In this demo one server holds
        both the operator and the verifier keys: they are separate roles, not separate parties.
      </p>
      <section className="card">
        <h2>Start here</h2>
        <p className="small muted">Marta, a fictional household, earns euros for pausing her EV at peak time. One button, about a minute, no sign-up.</p>
        <Link href="/stellar/demo">
          <button className="primary">See Marta&apos;s story →</button>
        </Link>
      </section>
      <div className="row">
        <Link href="/stellar/home">{wallet ? "Your household wallet →" : "Get a household wallet →"}</Link>
        <Link href="/stellar/replay">Replay a real peak day</Link>
        <Link href="/stellar/buyer">Buyer view</Link>
        {process.env.NEXT_PUBLIC_PRODUCT !== "stellar" && <Link href="/">Hedera version</Link>}
        {view && (
          <a href={`https://lab.stellar.org/r/testnet/contract/${view.contractId}`} target="_blank" rel="noreferrer">
            Contract on testnet
          </a>
        )}
      </div>
      <section className="card">
        <h2>New round</h2>
        {view?.home?.device && <p className="small muted">Your {view.home.device} takes part, and its payout goes to your wallet.</p>}
        <RunRound home={view?.home?.device ? wallet : null} onDone={refresh} readOnly={view?.canRun === false} />
      </section>
      <section className="card">
        <h2>Recent rounds</h2>
        {error && <p className="muted">{error}</p>}
        {view ? <Rounds rounds={view.rounds} tokenCode={view.tokenCode} empty="No rounds yet." /> : !error && <p className="muted">Reading the contract…</p>}
      </section>
    </main>
  );
}
