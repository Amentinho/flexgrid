"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { HOME_DEVICES, READ_ONLY } from "@/lib/stellar/config";
import { Labels, Rounds, RunRound, useStellar, WALLET_KEY } from "../ui";
import { createHome, openHome } from "./wallet";

const NAMES: Record<string, string> = { ev: "EV charger", heatpump: "Heat pump", boiler: "Water heater" };

/** STELLAR household screen, built for a phone: one passkey wallet, one demo device, its payouts. */
export default function HomePage() {
  const [wallet, setWallet] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setWallet(localStorage.getItem(WALLET_KEY)), []);
  const { view, error, refresh } = useStellar(wallet);
  const home = view?.home?.wallet === wallet ? view?.home : undefined;

  const go = async (label: string, work: () => Promise<string>) => {
    setBusy(label);
    setProblem(null);
    try {
      const address = await work();
      localStorage.setItem(WALLET_KEY, address);
      setWallet(address);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <main className="wrap" style={{ maxWidth: 440 }}>
      <div className="row spread">
        <h1>Your home</h1>
        <Labels />
      </div>
      {!wallet ? (
        <section className="card" style={{ display: "grid", gap: 10 }}>
          <h2>Pick your demo device</h2>
          {view?.canRun === false && <p className="small muted">{READ_ONLY}</p>}
          <p className="muted small">You get your own copy of it, with a wallet unlocked by your face or fingerprint. The choice is permanent.</p>
          {HOME_DEVICES.map((d) => (
            <button key={d} className="primary" disabled={!!busy || view?.canRun === false} onClick={() => go(d, () => createHome(d))}>
              {busy === d ? "Creating your wallet…" : NAMES[d]}
            </button>
          ))}
          <button disabled={!!busy} onClick={() => go("open", openHome)}>
            I already have a wallet
          </button>
        </section>
      ) : (
        <>
          <section className="card tile">
            <div className="l">Wallet balance</div>
            <div className="v">
              {home ? home.balance : "…"} {view?.tokenCode}
            </div>
            <div className="l">
              {home?.device ? `${NAMES[home.device] ?? home.device} · paid ${home.earned} ${view?.tokenCode} in all` : home ? "This wallet has no demo device." : "Reading the contract…"}
            </div>
            <a className="mono" href={`https://stellar.expert/explorer/testnet/contract/${wallet}`} target="_blank" rel="noreferrer">
              {wallet.slice(0, 8)}…{wallet.slice(-6)}
            </a>
          </section>
          {home?.device && (
            <section className="card">
              <h2>Offer flexibility</h2>
              <RunRound home={wallet} onDone={refresh} readOnly={view?.canRun === false} />
              <p className="small muted">
                A round buys only as much as the grid&apos;s budget allows, so your device does not win every time. After a round it loses, the log says why.
              </p>
            </section>
          )}
          <section className="card">
            <h2>Payouts</h2>
            <Rounds only="your home" rounds={home?.history ?? []} tokenCode={view?.tokenCode ?? "EURC"} empty="No round has included your device yet." />
          </section>
          <button
            onClick={() => {
              localStorage.removeItem(WALLET_KEY);
              setWallet(null);
            }}
          >
            Sign out of this phone
          </button>
        </>
      )}
      {(problem ?? error) && <p className="muted">{problem ?? error}</p>}
      <p className="small muted">
        Testnet money with no value. The wallet software is unaudited. <Link href="/stellar">Back to the market</Link>
      </p>
    </main>
  );
}
