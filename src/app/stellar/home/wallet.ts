/** The household's passkey wallet, in the browser (Smart Account Kit; unaudited, testnet only). */
import { ACCOUNT_WASM_HASH, PASSPHRASE, RPC_URL, WEBAUTHN_VERIFIER } from "@/lib/stellar/config";
import { walletAddress } from "@/lib/stellar/address";
import { adminHeaders } from "../ui";

async function kit() {
  const { SmartAccountKit, IndexedDBStorage } = await import("smart-account-kit");
  return new SmartAccountKit({ rpcUrl: RPC_URL, networkPassphrase: PASSPHRASE, accountWasmHash: ACCOUNT_WASM_HASH, webauthnVerifierAddress: WEBAUTHN_VERIFIER, storage: new IndexedDBStorage() });
}

/** Create a passkey, then ask the server to pay for the wallet and give it a demo device. */
export async function createHome(device: string): Promise<string> {
  const made = await (await kit()).createWallet("FLEXGRID", `My home (${device})`, { autoSubmit: false });
  if (!made.relayerPayload) throw new Error("The wallet kit returned no deployment to submit.");
  const res = await fetch("/api/stellar/wallet", { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ ...made.relayerPayload, device }) });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.wallet;
}

/**
 * Find an existing wallet: ask for its passkey and derive the address from the credential id. This only picks
 * which wallet to show (balances are public on chain); it is not a login and signs nothing.
 */
export async function openHome(): Promise<string> {
  const found = (await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), userVerification: "required" } })) as PublicKeyCredential | null;
  if (!found) throw new Error("No passkey chosen.");
  return walletAddress((await kit()).deployerPublicKey, new Uint8Array(found.rawId));
}
