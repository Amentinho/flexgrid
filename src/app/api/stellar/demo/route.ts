import { after } from "next/server";
import { access } from "@/lib/stellar/access";
import { loadStellarConfig, loadStellarPublic, READ_ONLY } from "@/lib/stellar/config";
import { demoState, runDemo } from "@/lib/stellar/demo";
import { takeRound } from "@/lib/stellar/lock";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const UNREACHABLE = "Stellar testnet did not answer. Nothing was lost: try again in a moment.";

/** STELLAR: can the judge demo run now, and where is Marta's latest receipt? */
export async function GET(req: Request) {
  const auth = access(req);
  try {
    const state = await demoState(loadStellarPublic(), auth.ok && !auth.public);
    return Response.json(auth.ok ? state : { ...state, ok: false, message: auth.error }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error(e);
    return Response.json({ ok: false, message: UNREACHABLE, lastReceipt: null }, { status: 503 });
  }
}

/** STELLAR: run Marta's round. Streams one JSON object per line: {step}, then {done, receipt} or {error}. */
export async function POST(req: Request) {
  const auth = access(req);
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
  if (!loadStellarPublic().canRun) return Response.json({ error: READ_ONLY }, { status: 503 });
  const release = takeRound();
  if (!release) return Response.json({ error: "Someone else is running the demo right now. It takes under a minute: try again shortly." }, { status: 409 });

  let cfg;
  try {
    cfg = loadStellarConfig();
    const state = await demoState(loadStellarPublic(), !auth.public);
    if (!state.ok) {
      release();
      return Response.json({ error: state.message, retryAfterS: state.retryAfterS }, { status: 429 });
    }
  } catch (e) {
    release();
    console.error(e);
    return Response.json({ error: UNREACHABLE }, { status: 503 });
  }

  const enc = new TextEncoder();
  let ctrl: ReadableStreamDefaultController<Uint8Array> | undefined;
  const send = (value: unknown) => {
    try {
      ctrl?.enqueue(enc.encode(JSON.stringify(value) + "\n"));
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
  const work = (async () => {
    try {
      const receipt = await runDemo(cfg, (step) => send({ step }));
      send({ done: true, receipt });
    } catch (e) {
      console.error(e);
      send({ error: "Something went wrong on the way to Stellar testnet. No money is lost: an unfinished round is refunded. Try again in a couple of minutes." });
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
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
