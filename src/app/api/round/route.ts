import { after } from "next/server";
import { authorizeAdmin, roundDepsFromEnv } from "@/lib/dashboard/admin";
import { checkPublic } from "@/lib/dashboard/public";
import { loadMarketConfig } from "@/lib/hedera/config";
import { runRound } from "@/lib/market/round";
import { OWNER_EVENTS } from "@/lib/sim/devices";

export const dynamic = "force-dynamic";
// A round makes ~20 Hedera transactions plus ENS writes on Sepolia: about 1–2 minutes.
export const maxDuration = 300;

let running = false;

/**
 * Admin, or anyone in the open demo (PUBLIC_DEMO=on, rate-limited from the HCS log): run one market round and stream its progress, line by line, as plain text.
 * Body (optional JSON): { "force": true } plans from the recorded day if no hour is stressed;
 * { "events": ["ev", "workshop"] } triggers simulated owner events for those devices (see OWNER_EVENTS).
 */
export async function POST(req: Request) {
  const auth = authorizeAdmin(req);
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
  if (running) return Response.json({ error: "A round is already running." }, { status: 409 });
  if (auth.public) {
    const gate = await checkPublic(loadMarketConfig(), "round").catch((e) => ({ ok: false as const, error: `Could not check the open-demo limits: ${e instanceof Error ? e.message : e}`, retryAfterS: 30 }));
    if (!gate.ok) return Response.json({ error: gate.error }, { status: 429, headers: { "Retry-After": String(gate.retryAfterS) } });
  }
  const body = (await req.json().catch(() => ({}))) as { force?: boolean; events?: unknown };
  const ownerEvents = Array.isArray(body.events) ? body.events.filter((x): x is string => typeof x === "string" && x in OWNER_EVENTS) : [];

  // The round must finish even if the visitor closes the tab: it has opened escrow positions that need settling.
  // So progress lines are best-effort (dropped once the client is gone) and the work is kept alive with after().
  const enc = new TextEncoder();
  let ctrl: ReadableStreamDefaultController<Uint8Array> | undefined;
  let gone = false;
  const say = (line: string) => {
    if (gone || !ctrl) return;
    try {
      ctrl.enqueue(enc.encode(line + "\n"));
    } catch {
      gone = true;
    }
  };
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      ctrl = c;
    },
    cancel() {
      gone = true;
    },
  });
  running = true;
  const work = (async () => {
    try {
      const deps = roundDepsFromEnv(process.env, { force: body.force ?? true, ownerEvents, say });
      say(deps.llm ? "Agents bid with Claude." : "No ANTHROPIC_API_KEY: agents use the rule-based fallback bid.");
      const s = await runRound(deps);
      const waiting = s.outcomes.filter((o) => o.schedule && !o.approved).length;
      say(waiting ? `DONE: ${waiting} payout(s) wait for approval.` : "DONE");
    } catch (e) {
      say(`ERROR: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      running = false;
      if (!gone) {
        try {
          ctrl?.close();
        } catch {
          /* already closed */
        }
      }
    }
  })();
  after(work);
  return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
