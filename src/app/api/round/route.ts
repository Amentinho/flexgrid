import { authorizeAdmin, roundDepsFromEnv } from "@/lib/dashboard/admin";
import { runRound } from "@/lib/market/round";

export const dynamic = "force-dynamic";
// A round makes ~20 Hedera transactions plus ENS writes on Sepolia: about 1–2 minutes.
export const maxDuration = 300;

let running = false;

/**
 * Admin: run one market round and stream its progress, line by line, as plain text.
 * Body (optional JSON): { "force": true } plans from the recorded day if no hour is stressed.
 */
export async function POST(req: Request) {
  const auth = authorizeAdmin(req);
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
  if (running) return Response.json({ error: "A round is already running." }, { status: 409 });
  const body = (await req.json().catch(() => ({}))) as { force?: boolean };

  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      running = true;
      const say = (line: string) => controller.enqueue(enc.encode(line + "\n"));
      try {
        const deps = roundDepsFromEnv(process.env, { force: body.force ?? true, say });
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
