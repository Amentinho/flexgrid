"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { REPLAY_LABEL, replayPrices } from "@/lib/stellar/replay-data";
import { Rounds, RunRound, useStellar, WALLET_KEY } from "../ui";

const W = 700;
const H = 180;

/** The recorded day's spot price, one bar per 15 minutes. */
function DayChart() {
  const prices = replayPrices();
  const max = Math.max(...prices.map((p) => p.eurPerMWh));
  const peak = prices.find((p) => p.eurPerMWh === max)!;
  const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  return (
    <figure style={{ margin: 0 }}>
      <figcaption className="small muted">
        Spot price, €/MWh, Spanish local time. Peak €{Math.round(max)} at {hhmm(peak.min)}.
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H + 16}`} style={{ width: "100%" }} role="img" aria-label={`Spot price over the day, peaking at ${Math.round(max)} euros per megawatt hour at ${hhmm(peak.min)}`}>
        {prices.map((p) => (
          <rect key={p.min} x={(p.min / 1440) * W} y={H - (Math.max(0, p.eurPerMWh) / max) * H} width={W / 96 - 1} height={(Math.max(0, p.eurPerMWh) / max) * H} fill={p.min === peak.min ? "var(--accent)" : "var(--bar)"} />
        ))}
        {[0, 6, 12, 18].map((h) => (
          <text key={h} x={(h / 24) * W} y={H + 13} fontSize="12" fill="var(--ink-2)">
            {hhmm(h * 60)}
          </text>
        ))}
      </svg>
    </figure>
  );
}

export default function ReplayPage() {
  const [wallet, setWallet] = useState<string | null>(null);
  useEffect(() => setWallet(localStorage.getItem(WALLET_KEY)), []);
  const { view, error, refresh } = useStellar(wallet);
  return (
    <main className="wrap" style={{ maxWidth: 760 }}>
      <h1>A real Spanish peak day</h1>
      <div className="row">
        <span className="badge">Stellar testnet</span>
        <span className="badge sim">{REPLAY_LABEL}</span>
      </div>
      <p className="muted">
        Prices, demand and CO2 were recorded from Red Eléctrica. The market runs on the morning peak and then the evening peak, with real testnet transactions. Devices, their meters and the outdoor temperature are
        simulated or assumed.
      </p>
      <Link href="/stellar">← Back to the market</Link>
      <section className="card">
        <DayChart />
      </section>
      <section className="card">
        <RunRound home={view?.home?.device ? wallet : null} onDone={refresh} replay readOnly={view?.canRun === false} />
      </section>
      <section className="card">
        <h2>Replayed rounds</h2>
        {error && <p className="muted">{error}</p>}
        {view && <Rounds rounds={view.rounds.filter((r) => r.replay)} tokenCode={view.tokenCode} empty="Not replayed yet." />}
      </section>
    </main>
  );
}
