import { describe, expect, it } from "vitest";
import {
  HCS_MAX_BYTES,
  decodeEvent,
  encodeEvent,
  sha256Hex,
  truncateUtf8,
  type FlexEvent,
} from "@/lib/hcs/events";

const bid = (why: string): FlexEvent => ({
  v: 1,
  t: "bid",
  round: "r-0001",
  agent: "ev.flexgrid.eth",
  kW: 8,
  price: "12.40",
  decidedBy: "llm",
  model: "test-model",
  why,
});

describe("HCS event encoding", () => {
  it("round-trips a small event unchanged", () => {
    const e = bid("slack of 5h before the 07:00 deadline");
    const json = encodeEvent(e);
    expect(decodeEvent(json)).toEqual(e);
  });

  it("trims a long rationale to fit 1024 bytes and keeps a hash of the full text", () => {
    const long = "weighing the cost of waiting against the deadline. ".repeat(60);
    const json = encodeEvent(bid(long));
    expect(Buffer.byteLength(json, "utf8")).toBeLessThanOrEqual(HCS_MAX_BYTES);
    const decoded = decodeEvent(json) as Extract<FlexEvent, { t: "bid" }>;
    expect(decoded.whyHash).toBe(sha256Hex(long));
    expect(decoded.why!.endsWith("…")).toBe(true);
    expect(long.startsWith(decoded.why!.slice(0, -1))).toBe(true);
  });

  it("handles multi-byte and escape-heavy text without exceeding the limit", () => {
    const nasty = 'é"\\\n🔋'.repeat(400);
    const json = encodeEvent(bid(nasty));
    expect(Buffer.byteLength(json, "utf8")).toBeLessThanOrEqual(HCS_MAX_BYTES);
    expect(decodeEvent(json)).not.toBeNull();
  });

  it("rejects invalid events", () => {
    expect(() => encodeEvent({ ...bid("x"), price: "12.345" } as FlexEvent)).toThrow();
    expect(() => encodeEvent({ ...bid("x"), kW: -1 } as FlexEvent)).toThrow();
  });

  it("decodeEvent returns null for foreign or malformed messages", () => {
    expect(decodeEvent("not json")).toBeNull();
    expect(decodeEvent(JSON.stringify({ hello: "world" }))).toBeNull();
  });

  it("requires readings to be labelled as simulated", () => {
    const reading = {
      v: 1,
      t: "reading",
      round: "r-1",
      agent: "boiler.flexgrid.eth",
      source: "real-meter",
      beforeKWh: 3,
      afterKWh: 0.4,
    } as unknown as FlexEvent;
    expect(() => encodeEvent(reading)).toThrow();
  });
});

describe("truncateUtf8", () => {
  it("never splits a code point", () => {
    expect(truncateUtf8("🔋🔋", 5)).toBe("🔋");
    expect(truncateUtf8("abc", 0)).toBe("");
    expect(truncateUtf8("abc", 10)).toBe("abc");
  });
});
