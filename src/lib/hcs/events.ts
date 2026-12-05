import { createHash } from "node:crypto";
import { z } from "zod";

/**
 * Audit-trail events written to the Hedera Consensus Service topic.
 * HCS caps a single message at 1024 bytes, so every event is encoded as compact
 * JSON and long free-text fields are trimmed (with a hash of the full text kept).
 */
export const HCS_MAX_BYTES = 1024;
export const SCHEMA_VERSION = 1;

/** Amounts are strings in FLEX display units with 2 decimals, e.g. "12.40". */
const amount = z.string().regex(/^\d+(\.\d{1,2})?$/);
const agent = z.string().min(1); // ENS name, e.g. "ev.flexgrid.eth"
const txId = z.string().min(1); // Hedera transaction id

const base = {
  v: z.literal(SCHEMA_VERSION),
  round: z.string().min(1),
};

export const needEvent = z.object({
  ...base,
  t: z.literal("need"),
  agent,
  kW: z.number().positive(),
  start: z.string(), // ISO time, start of the window
  end: z.string(),
  cap: amount, // max total FLEX the grid will pay
  signal: z.string().optional(), // e.g. "carbon 241 g/kWh very high (live)"
  why: z.string().optional(),
  whyHash: z.string().optional(),
});

export const bidEvent = z.object({
  ...base,
  t: z.literal("bid"),
  agent,
  kW: z.number().nonnegative(),
  price: amount,
  decidedBy: z.enum(["llm", "fallback"]),
  model: z.string().optional(),
  why: z.string().optional(),
  whyHash: z.string().optional(),
});

export const guardrailEvent = z.object({
  ...base,
  t: z.literal("guardrail"),
  agent,
  rule: z.string(),
  from: z.string(),
  to: z.string(),
});

export const awardEvent = z.object({
  ...base,
  t: z.literal("award"),
  winners: z.array(z.object({ agent, kW: z.number(), price: amount })),
  coveredKW: z.number(),
  total: amount,
  status: z.enum(["filled", "partially-filled", "unfilled"]),
});

export const escrowEvent = z.object({
  ...base,
  t: z.literal("escrow"),
  agent,
  kind: z.enum(["payment-lock", "bond-lock"]),
  amount,
  tx: txId,
});

export const readingEvent = z.object({
  ...base,
  t: z.literal("reading"),
  agent,
  source: z.literal("simulated-meter"),
  beforeKWh: z.number(),
  afterKWh: z.number(),
  cause: z.string().max(160).optional(),
});

/**
 * The randomness behind this round's SIMULATED meter, drawn after the bids are locked (so no agent can know it
 * when bidding). `hedera-prng`: a Hedera PRNG transaction (`tx`) produced `value`; `configured`: the PRNG was
 * unavailable and the configured seed was used. `events` lists owner events a visitor triggered for this round.
 * With these fields anyone can replay every reading of the round.
 */
export const seedEvent = z.object({
  ...base,
  t: z.literal("seed"),
  source: z.enum(["hedera-prng", "configured"]),
  value: z.string().min(1).max(40),
  tx: z.string().optional(),
  events: z.array(z.string().max(20)).max(8).optional(),
});

export const verifyEvent = z.object({
  ...base,
  t: z.literal("verify"),
  agent,
  committedKWh: z.number(),
  deliveredKWh: z.number(),
  ok: z.boolean(),
});

export const settleEvent = z.object({
  ...base,
  t: z.literal("settle"),
  agent,
  paid: amount,
  bondReturned: amount,
  tx: txId,
});

export const penaltyEvent = z.object({
  ...base,
  t: z.literal("penalty"),
  agent,
  bondForfeited: amount,
  refunded: amount,
  tx: txId,
  failures: z.number().int().nonnegative(),
});

export const approvalEvent = z.object({
  ...base,
  t: z.literal("approval"),
  agent,
  amount,
  state: z.enum(["required", "approved", "rejected"]),
  schedule: z.string().optional(), // Hedera schedule id holding the pending vault release
  contract: z.string().optional(), // FlexEscrow contract id holding the pending release (escrow-contract mode)
  release: z.enum(["settle", "penalty"]).optional(),
  price: amount.optional(),
  failures: z.number().int().nonnegative().optional(),
});

export const pruneEvent = z.object({
  ...base,
  t: z.literal("prune"),
  agent,
  failures: z.number().int(),
  ensTx: z.string().optional(), // Sepolia tx hash of the unregister call
});

/** A pruned agent is let back in by the market operator; its failure history starts afresh. */
export const readmitEvent = z.object({
  ...base,
  t: z.literal("readmit"),
  agent,
  reason: z.string().max(200).optional(),
  ensTx: z.string().optional(), // Sepolia tx hash of the re-register call
});

/**
 * A reward paid through the grid's governed Bloxchain account on Sepolia (phase 2). The grid agent requests it
 * (the contract checks the recipient against its allowlist); a human approval signature releases it.
 */
export const rewardEvent = z.object({
  ...base,
  t: z.literal("reward"),
  agent,
  state: z.enum(["requested", "approved", "rejected"]),
  wei: z.string().regex(/^\d+$/),
  account: z.string().min(1), // governed account address (Sepolia)
  bloxTx: z.string().optional(), // Bloxchain transaction id inside the account
  tx: z.string().optional(), // Sepolia tx hash
  reason: z.string().max(200).optional(), // contract error when rejected
});

export const flexEvent = z.discriminatedUnion("t", [
  needEvent,
  bidEvent,
  guardrailEvent,
  awardEvent,
  escrowEvent,
  readingEvent,
  seedEvent,
  verifyEvent,
  settleEvent,
  penaltyEvent,
  approvalEvent,
  pruneEvent,
  readmitEvent,
  rewardEvent,
]);

export type FlexEvent = z.infer<typeof flexEvent>;
export type FlexEventType = FlexEvent["t"];

const byteLength = (s: string) => Buffer.byteLength(s, "utf8");

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Cut a string so its UTF-8 encoding fits in maxBytes (never splits a code point). */
export function truncateUtf8(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (byteLength(text) <= maxBytes) return text;
  let out = "";
  let used = 0;
  for (const ch of text) {
    const n = byteLength(ch);
    if (used + n > maxBytes) break;
    out += ch;
    used += n;
  }
  return out;
}

/**
 * Validate an event and encode it as compact JSON that fits in one HCS message.
 * If it is too large, the free-text `why` field is trimmed and `whyHash` holds
 * the sha256 of the full text. Throws if it still does not fit.
 */
export function encodeEvent(event: FlexEvent): string {
  const parsed = flexEvent.parse(event);
  let json = JSON.stringify(parsed);
  if (byteLength(json) <= HCS_MAX_BYTES) return json;

  if ("why" in parsed && typeof parsed.why === "string") {
    const full = parsed.why;
    const withHash = { ...parsed, why: "", whyHash: parsed.whyHash ?? sha256Hex(full) };
    const overhead = byteLength(JSON.stringify(withHash));
    // Leave room for the ellipsis and possible JSON escaping of the trimmed text.
    let budget = HCS_MAX_BYTES - overhead - 3;
    while (budget > 0) {
      const trimmed = truncateUtf8(full, budget) + "…";
      json = JSON.stringify({ ...withHash, why: trimmed });
      if (byteLength(json) <= HCS_MAX_BYTES) return json;
      budget -= Math.max(1, byteLength(json) - HCS_MAX_BYTES);
    }
    json = JSON.stringify(withHash);
    if (byteLength(json) <= HCS_MAX_BYTES) return json;
  }
  throw new Error(`HCS event too large (${byteLength(json)} bytes > ${HCS_MAX_BYTES})`);
}

/** Parse a message body read back from the mirror node. Returns null if it is not a valid event. */
export function decodeEvent(body: string): FlexEvent | null {
  try {
    const r = flexEvent.safeParse(JSON.parse(body));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
