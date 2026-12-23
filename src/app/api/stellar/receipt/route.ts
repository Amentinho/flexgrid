import { StrKey } from "@stellar/stellar-sdk";
import { loadStellarPublic } from "@/lib/stellar/config";
import { stellarReceipt } from "@/lib/stellar/receipt";

export const dynamic = "force-dynamic";

/** STELLAR: one payout's receipt, `?account=G...|C...&round=N`. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const account = q.get("account") ?? "";
  const round = q.get("round") ?? "";
  if (!(StrKey.isValidContract(account) || StrKey.isValidEd25519PublicKey(account)) || !/^\d{1,15}$/.test(round)) return Response.json({ error: "Not a receipt address." }, { status: 400 });
  try {
    const receipt = await stellarReceipt(loadStellarPublic(), account, BigInt(round));
    if (!receipt) return Response.json({ error: "This receipt is not stored any more: an account keeps its last 3 payouts." }, { status: 404 });
    return Response.json(receipt, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error(e);
    return Response.json({ error: "Stellar testnet did not answer. Try again in a moment." }, { status: 503 });
  }
}
