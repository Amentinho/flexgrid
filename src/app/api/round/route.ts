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

  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      running = true;
      const say = (line: string) => controller.enqueue(enc.encode(line + "\n"));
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
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
