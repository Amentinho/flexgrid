/**
 * Pull the on-chain transactions out of a streamed round log, so the dashboard can list each one with a
 * link to its explorer as it happens. Hedera transaction ids look like `0.0.123@1700000000.123456789`,
 * Sepolia transaction hashes like `0x` + 64 hex digits.
 */
export interface LiveTx {
  chain: "Hedera" | "Sepolia";
  id: string;
  /** What the line was about, without the id. */
  what: string;
}

const HEDERA_TX = /0\.0\.\d+@\d+\.\d+(?:\?scheduled)?/g;
const SEPOLIA_TX = /0x[0-9a-fA-F]{64}\b/g;

export function extractTxs(log: string): LiveTx[] {
  const out: LiveTx[] = [];
  const seen = new Set<string>();
  for (const raw of log.split("\n")) {
    const line = raw.trim();
    const found: LiveTx[] = [
      ...[...line.matchAll(HEDERA_TX)].map((m) => ({ chain: "Hedera" as const, id: m[0] })),
      ...[...line.matchAll(SEPOLIA_TX)].map((m) => ({ chain: "Sepolia" as const, id: m[0] })),
    ].map((t) => ({ ...t, what: describe(line) }));
    for (const t of found) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      out.push(t);
    }
  }
  return out;
}

/** The line without ids and leftover punctuation, shortened. */
function describe(line: string): string {
  const s = line
    .replace(HEDERA_TX, "")
    .replace(SEPOLIA_TX, "")
    .replace(/\(\s*\)|\(tx\s*\)|\btx\s*(?=\)|$)/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/[\s:;,(-]+$/, "")
    .trim();
  return s.length > 110 ? `${s.slice(0, 107)}…` : s;
}
