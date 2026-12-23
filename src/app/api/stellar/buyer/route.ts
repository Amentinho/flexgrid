import { buyerView } from "@/lib/stellar/buyer";
import { loadStellarPublic } from "@/lib/stellar/config";

export const dynamic = "force-dynamic";

/** STELLAR: totals and receipts for the buyer of flexibility. */
export async function GET() {
  try {
    return Response.json(await buyerView(loadStellarPublic()), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error(e);
    return Response.json({ error: "Stellar testnet did not answer. Try again in a moment." }, { status: 503 });
  }
}
