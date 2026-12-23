import { after } from "next/server";
import { claudeBidder } from "@/lib/agents/llm";
import { access } from "@/lib/stellar/access";
import { loadStellarConfig, loadStellarPublic, READ_ONLY } from "@/lib/stellar/config";
import { takeRound } from "@/lib/stellar/lock";
import { runStellarReplay } from "@/lib/stellar/replay";
import { runStellarRound, type StellarRoundDeps } from "@/lib/stellar/round";
import { isWallet } from "@/lib/stellar/view";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** STELLAR: run one testnet round and stream its progress as plain text. Body: { home?: "C...", events?: [...], replay?: true } */
export async function POST(req: Request) {
  const auth = access(req);
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
  if (!loadStellarPublic().canRun) return Response.json({ error: READ_ONLY }, { status: 503 });
  const body = (await req.json().catch(() => ({}))) as { home?: unknown; events?: unknown; replay?: unknown };
  if (body.home !== undefined && !isWallet(body.home)) return Response.json({ error: "Not a wallet address." }, { status: 400 });
  const release = takeRound();
  if (!release) return Response.json({ error: "A round is already running." }, { status: 409 });

  const enc = new TextEncoder();
  let ctrl: ReadableStreamDefaultController<Uint8Array> | undefined;
  const say = (line: string) => {
    try {
      ctrl?.enqueue(enc.encode(line + "\n"));
    } catch {
      ctrl = undefined; // the visitor left; the round carries on
    }
  };
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      ctrl = c;
    },
    cancel() {
      ctrl = undefined;
    },
  });
  const deps: Omit<StellarRoundDeps, "cfg"> = {
    llm: claudeBidder(),
    home: body.home as string | undefined,
    ownerEvents: Array.isArray(body.events) ? body.events.filter((x): x is string => typeof x === "string") : [],
    unlimited: !auth.public,
    say,
  };
  const work = (async () => {
    try {
      await (body.replay === true ? runStellarReplay : runStellarRound)({ ...deps, cfg: loadStellarConfig() });
      say("DONE");
    } catch (e) {
      say(`ERROR: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    } finally {
      release();
      try {
        ctrl?.close();
      } catch {
        /* already closed */
      }
    }
  })();
  after(work);
  return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
