"use client";

import { useState } from "react";

/**
 * Spot price for peninsular Spain, one bar per 15 minutes. A single series, so no legend:
 * the title names it. The hour the grid agent plans to buy flexibility in is the accent
 * colour and labelled directly; every bar has a hover/focus tooltip; a table view is below.
 */
export function PriceChart(props: { prices: { t: string; eur: number }[]; window?: { start: string; end: string } | null; now: string; tz: string }) {
  const { prices, window: win, tz } = props;
  const [hover, setHover] = useState<number | null>(null);
  if (!prices.length) return <p className="muted">No price data.</p>;

  const W = 720, H = 210, padL = 40, padR = 8, padT = 30, padB = 24;
  const max = Math.ceil(Math.max(...prices.map((p) => p.eur)) / 50) * 50;
  const min = 0;
  const x0 = Date.parse(prices[0].t);
  const x1 = Date.parse(prices[prices.length - 1].t) + 15 * 60_000;
  const sx = (t: number) => padL + ((t - x0) / (x1 - x0)) * (W - padL - padR);
  const sy = (v: number) => padT + (1 - (v - min) / (max - min)) * (H - padT - padB);
  const slot = (W - padL - padR) / prices.length;
  const bw = Math.min(24, Math.max(1, slot - 2)); // 2px surface gap between bars
  const inWin = (t: string) => !!win && t >= win.start && t < win.end;
  const time = (t: string | number) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(new Date(t));
  const ticks = [0, max / 2, max];
  const hours = prices.filter((p) => new Date(p.t).getUTCMinutes() === 0 && new Date(p.t).getUTCHours() % 3 === 0);
  const nowX = sx(Date.parse(props.now));

  const winMid = win ? sx((Date.parse(win.start) + Date.parse(win.end)) / 2) : 0;
  const winTop = win ? Math.min(...prices.filter((p) => inWin(p.t)).map((p) => sy(p.eur))) : 0;
  const r = 2; // rounded data end (bars here are thin, so 2px instead of 4px)

  const bar = (i: number) => {
    const p = prices[i];
    const x = padL + i * slot + (slot - bw) / 2;
    const y = sy(p.eur);
    const h = Math.max(0, sy(0) - y);
    const rr = Math.min(r, bw / 2, h);
    // square at the baseline, rounded at the data end
    return `M${x},${sy(0)} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + bw - rr} Q${x + bw},${y} ${x + bw},${y + rr} V${sy(0)} Z`;
  };

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Day-ahead spot price for Spain, euros per MWh, every 15 minutes">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={padL} x2={W - padR} y1={sy(v)} y2={sy(v)} stroke={v === 0 ? "var(--axis)" : "var(--grid)"} strokeWidth={1} />
            <text x={padL - 6} y={sy(v) + 4} textAnchor="end" fontSize={11} fill="var(--ink-2)">{v}</text>
          </g>
        ))}
        {hours.filter((p) => Math.abs(sx(Date.parse(p.t)) - nowX) > 24).map((p) => (
          <text key={p.t} x={sx(Date.parse(p.t))} y={H - 6} textAnchor="middle" fontSize={11} fill="var(--ink-2)">{time(p.t)}</text>
        ))}
        {prices.map((p, i) => (
          <path key={p.t} d={bar(i)} fill={inWin(p.t) ? "var(--accent)" : "var(--bar)"} opacity={hover === null || hover === i ? 1 : 0.75} />
        ))}
        {nowX > padL && nowX < W - padR && (
          <g>
            <line x1={nowX} x2={nowX} y1={padT} y2={sy(0)} stroke="var(--ink-2)" strokeDasharray="3 3" strokeWidth={1} />
            <text x={nowX} y={H - 6} textAnchor="middle" fontSize={11} fontWeight={600} fill="var(--ink)">now</text>
          </g>
        )}
        {win && (
          <text x={Math.max(padL + 70, Math.min(W - padR - 70, winMid))} y={Math.max(12, winTop - 8)} textAnchor="middle" fontSize={11} fontWeight={600} fill="var(--ink)">grid buys flexibility here</text>
        )}
        {/* hit targets wider than the bars */}
        {prices.map((p, i) => (
          <rect
            key={`hit-${p.t}`}
            x={padL + i * slot}
            y={padT}
            width={slot}
            height={H - padT - padB}
            fill="transparent"
            tabIndex={0}
            aria-label={`${time(p.t)}: €${p.eur.toFixed(2)}/MWh`}
            onPointerMove={() => setHover(i)}
            onPointerLeave={() => setHover(null)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
          />
        ))}
      </svg>
      {hover !== null && (
        <div className="tip" style={{ left: `${(sx(Date.parse(prices[hover].t)) / W) * 100}%`, top: `${(sy(prices[hover].eur) / H) * 100}%` }}>
          <strong>€{prices[hover].eur.toFixed(2)}</strong>/MWh <span className="muted">· {time(prices[hover].t)}{inWin(prices[hover].t) ? " · planned window" : ""}</span>
        </div>
      )}
      <details className="small muted">
        <summary>Show as table</summary>
        <table>
          <thead><tr><th>Time ({tz})</th><th>€/MWh</th><th></th></tr></thead>
          <tbody>{prices.map((p) => <tr key={p.t}><td>{time(p.t)}</td><td>{p.eur.toFixed(2)}</td><td>{inWin(p.t) ? "planned window" : ""}</td></tr>)}</tbody>
        </table>
      </details>
    </div>
  );
}
