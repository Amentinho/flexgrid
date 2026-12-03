import { describe, expect, it } from "vitest";
import { decodePage, readTopicEvents, type MirrorTopicPage } from "@/lib/hcs/mirror";
import { encodeEvent, type FlexEvent } from "@/lib/hcs/events";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const need: FlexEvent = {
  v: 1,
  t: "need",
  round: "r-1",
  agent: "grid.flexgrid.eth",
  kW: 20,
  start: "18:00",
  end: "19:00",
  cap: "60.00",
};

const msg = (seq: number, body: string) => ({
  consensus_timestamp: `1700000000.00000000${seq}`,
  message: b64(body),
  sequence_number: seq,
});

describe("mirror node decoding", () => {
  it("decodes valid events and skips foreign messages", () => {
    const page: MirrorTopicPage = {
      messages: [msg(1, encodeEvent(need)), msg(2, "hello"), msg(3, JSON.stringify({ t: "bid" }))],
    };
    const out = decodePage(page);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ seq: 1, event: need });
  });

  it("follows links.next pagination and passes the sequence filter", async () => {
    const urls: string[] = [];
    const pages: Record<string, MirrorTopicPage> = {
      first: { messages: [msg(5, encodeEvent(need))], links: { next: "/api/v1/topics/0.0.9/messages?page=2" } },
      second: { messages: [msg(6, encodeEvent({ ...need, round: "r-2" }))], links: { next: null } },
    };
    const fakeFetch = (async (url: string) => {
      urls.push(url);
      const body = url.includes("page=2") ? pages.second : pages.first;
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;

    const events = await readTopicEvents("https://testnet.mirrornode.hedera.com/api/v1", "0.0.9", {
      afterSeq: 4,
      fetchImpl: fakeFetch,
    });
    expect(events.map((e) => e.seq)).toEqual([5, 6]);
    expect(urls[0]).toContain("sequencenumber=gt%3A4");
    expect(urls[1]).toBe("https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.9/messages?page=2");
  });

  it("returns an empty list when the topic is not on the mirror yet", async () => {
    const fakeFetch = (async () => new Response("{}", { status: 404 })) as unknown as typeof fetch;
    expect(await readTopicEvents("https://x/api/v1", "0.0.1", { fetchImpl: fakeFetch })).toEqual([]);
  });
});
