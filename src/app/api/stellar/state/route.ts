import { loadStellarPublic } from "@/lib/stellar/config";
import { isWallet, stellarView } from "@/lib/stellar/view";

export const dynamic = "force-dynamic";

/** STELLAR: recent rounds and, with ?wallet=C..., one household's device, balance and payouts. */
export async function GET(req: Request) {
  const wallet = new URL(req.url).searchParams.get("wallet") ?? undefined;
  if (wallet !== undefined && !isWallet(wallet)) return Response.json({ error: "Not a wallet address." }, { status: 400 });
  try {
    return Response.json(await stellarView(loadStellarPublic(), wallet), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message.split("\n")[0] : String(e) }, { status: 503 });
  }
}
