import { Keypair } from "@stellar/stellar-sdk";
import { access } from "@/lib/stellar/access";
import { invoke, sc, server } from "@/lib/stellar/chain";
import { isHomeDevice, loadStellarConfig, loadStellarPublic, READ_ONLY } from "@/lib/stellar/config";
import { meterPublicKey } from "@/lib/stellar/meter";
import { checkDeployment, sponsorDeployment } from "@/lib/stellar/sponsor";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

let last = 0;

/**
 * STELLAR: pay for a new passkey wallet and give it its own demo device. A device link is only ever written here,
 * for a wallet this same request has just deployed, and the contract never lets it change: nobody can take over
 * another household's device.
 */
export async function POST(req: Request) {
  const auth = access(req);
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
  if (!loadStellarPublic().canRun) return Response.json({ error: READ_ONLY }, { status: 503 });
  const body = (await req.json().catch(() => ({}))) as { func?: unknown; auth?: unknown; device?: unknown };
  if (!isHomeDevice(body.device)) return Response.json({ error: "Choose a device." }, { status: 400 });
  let deployment;
  try {
    deployment = checkDeployment(body);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Bad request." }, { status: 400 });
  }
  if (auth.public && Date.now() - last < 15_000) return Response.json({ error: "Another wallet was just created. Try again in a moment." }, { status: 429 });
  last = Date.now();
  try {
    const cfg = loadStellarConfig();
    const s = server(cfg.rpcUrl);
    const deployTx = await sponsorDeployment(s, cfg.sponsorKey, deployment);
    // A round may be using the operator account at the same moment (sequence clash), so try a few times:
    // without the link the new wallet would have no device.
    const link = () => invoke(s, Keypair.fromSecret(cfg.operatorKey), cfg.contractId, "register", [sc.address(deployment.contractId), sc.symbol(body.device as string), sc.bytes(meterPublicKey(cfg.meterSecret, deployment.contractId))]);
    const pause = () => new Promise((r) => setTimeout(r, 6000));
    const linked = await link().catch(() => pause().then(link)).catch(() => pause().then(link));
    return Response.json({ wallet: deployment.contractId, deployTx, linkTx: linked.hash });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message.split("\n")[0] : String(e) }, { status: 502 });
  }
}
