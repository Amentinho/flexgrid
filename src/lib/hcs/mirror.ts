import { decodeEvent, type FlexEvent } from "./events";

/** Shape of one item in GET /api/v1/topics/{topicId}/messages (mirror node REST). */
export interface MirrorTopicMessage {
  consensus_timestamp: string; // "seconds.nanos"
  message: string; // base64
  sequence_number: number;
  payer_account_id?: string;
}

export interface MirrorTopicPage {
  messages: MirrorTopicMessage[];
  links?: { next?: string | null };
}

export interface LoggedEvent {
  seq: number;
  consensusTimestamp: string;
  payer?: string;
  event: FlexEvent;
}

/** Decode a page of mirror-node messages into FLEXGRID events, skipping anything that is not one. */
export function decodePage(page: MirrorTopicPage): LoggedEvent[] {
  const out: LoggedEvent[] = [];
  for (const m of page.messages ?? []) {
    const body = Buffer.from(m.message, "base64").toString("utf8");
    const event = decodeEvent(body);
    if (event) {
      out.push({
        seq: m.sequence_number,
        consensusTimestamp: m.consensus_timestamp,
        payer: m.payer_account_id,
        event,
      });
    }
  }
  return out;
}

/**
 * Read every event on the topic from the mirror node, oldest first, following
 * `links.next` pagination. `afterSeq` lets callers poll for new events only.
 */
export async function readTopicEvents(
  mirrorBase: string,
  topicId: string,
  opts: { afterSeq?: number; maxPages?: number; fetchImpl?: typeof fetch } = {},
): Promise<LoggedEvent[]> {
  const f = opts.fetchImpl ?? fetch;
  const origin = new URL(mirrorBase).origin;
  const params = new URLSearchParams({ order: "asc", limit: "100" });
  if (opts.afterSeq !== undefined) params.set("sequencenumber", `gt:${opts.afterSeq}`);
  let url: string | null = `${mirrorBase}/topics/${topicId}/messages?${params}`;
  const events: LoggedEvent[] = [];
  let pages = 0;
  while (url && pages < (opts.maxPages ?? 50)) {
    const res = await f(url, { cache: "no-store" });
    if (res.status === 404) return events; // topic not yet visible on the mirror
    if (!res.ok) throw new Error(`mirror node ${res.status} for ${url}`);
    const page = (await res.json()) as MirrorTopicPage;
    events.push(...decodePage(page));
    url = page.links?.next ? origin + page.links.next : null;
    pages++;
  }
  return events;
}
