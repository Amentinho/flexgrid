/**
 * Fee sponsoring for household wallet creation. The browser builds the deployment of a passkey smart account;
 * this server pays for it. Because the server signs the transaction, the payload is checked strictly: it may
 * only create the known smart-account code, with passkey signers, no policies, and no use of the sponsor's own
 * authority.
 */
import { BASE_FEE, Keypair, Operation, StrKey, TransactionBuilder, hash, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { submit } from "./chain";
import { ACCOUNT_WASM_HASH, PASSPHRASE, WEBAUTHN_VERIFIER } from "./config";

/** Highest total fee (stroops) the sponsor will pay for one wallet: 5 XLM. */
const MAX_FEE = 50_000_000n;

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

export interface Deployment {
  func: xdr.HostFunction;
  auth: xdr.SorobanAuthorizationEntry[];
  contractId: string;
}

export function checkDeployment(payload: unknown, expect = { wasmHash: ACCOUNT_WASM_HASH, verifier: WEBAUTHN_VERIFIER }): Deployment {
  const bad = (why: string) => new Error(`not a household wallet deployment: ${why}`);
  const p = payload as { func?: unknown; auth?: unknown };
  if (typeof p?.func !== "string" || !Array.isArray(p.auth) || p.func.length > 4000 || p.auth.length !== 1) throw bad("shape");
  const func = xdr.HostFunction.fromXdr(p.func, "base64");
  if (func.type !== "hostFunctionTypeCreateContractV2") throw bad("not a contract creation");
  const create = func.createContractV2;
  if (create.executable.type !== "contractExecutableWasm" || hex(create.executable.wasmHash.toBytes()) !== expect.wasmHash) throw bad("unknown code");
  if (create.contractIdPreimage.type !== "contractIdPreimageFromAddress") throw bad("preimage");
  if (create.constructorArgs.length !== 2) throw bad("constructor");
  const [signers, policies] = create.constructorArgs.map((a) => scValToNative(a)) as [unknown, object];
  if (!Array.isArray(signers) || signers.length !== 1 || signers[0][0] !== "External" || signers[0][1] !== expect.verifier) throw bad("signer must be one passkey");
  if (policies && Object.keys(policies).length) throw bad("policies are not allowed");

  const auth = p.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(String(a), "base64"));
  for (const entry of auth) {
    // Source-account credentials would lend the sponsor's signature to the entry.
    if (entry.credentials.type === "sorobanCredentialsSourceAccount") throw bad("auth uses the sponsor");
    const inv = entry.rootInvocation;
    if (inv.function.type !== "sorobanAuthorizedFunctionTypeCreateContractV2HostFn" || inv.subInvocations.length) throw bad("auth covers more than the creation");
  }

  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({ networkId: networkId(), contractIdPreimage: create.contractIdPreimage }),
  );
  return { func, auth, contractId: contractAddress(preimage) };
}

const networkId = () => hash(Buffer.from(PASSPHRASE));
const contractAddress = (preimage: xdr.HashIdPreimage) => StrKey.encodeContract(hash(Buffer.from(preimage.toXdr())));

export async function sponsorDeployment(s: rpc.Server, sponsorKey: string, d: Deployment): Promise<string> {
  const sponsor = Keypair.fromSecret(sponsorKey);
  const tx = new TransactionBuilder(await s.getAccount(sponsor.publicKey()), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(Operation.invokeHostFunction({ func: d.func, auth: d.auth }))
    .setTimeout(60)
    .build();
  const ready = await s.prepareTransaction(tx);
  if (BigInt(ready.fee) > MAX_FEE) throw new Error("wallet deployment fee is unexpectedly high");
  ready.sign(sponsor);
  return (await submit(s, ready, "wallet deployment")).hash;
}
