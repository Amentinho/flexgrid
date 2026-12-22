/** Thin Soroban RPC helpers: read a contract function, or sign and send one and wait for it. */
import { Address, BASE_FEE, Contract, Keypair, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr, type Transaction } from "@stellar/stellar-sdk";
import { PASSPHRASE } from "./config";

export const sc = {
  address: (a: string) => new Address(a).toScVal(),
  u64: (v: bigint) => nativeToScVal(v, { type: "u64" }),
  i128: (v: bigint) => nativeToScVal(v, { type: "i128" }),
  symbol: (v: string) => nativeToScVal(v, { type: "symbol" }),
  /** `Vec<(Address, u64)>` */
  readings: (r: { account: string; wh: bigint }[]) => xdr.ScVal.scvVec(r.map((x) => xdr.ScVal.scvVec([new Address(x.account).toScVal(), nativeToScVal(x.wh, { type: "u64" })]))),
};

export const server = (rpcUrl: string) => new rpc.Server(rpcUrl);

const build = async (s: rpc.Server, source: string, contractId: string, fn: string, args: xdr.ScVal[]) =>
  new TransactionBuilder(await s.getAccount(source), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(fn, ...args))
    .setTimeout(60)
    .build();

/** Simulate only: nothing is signed or sent. `source` is any existing account. */
export async function read(s: rpc.Server, source: string, contractId: string, fn: string, args: xdr.ScVal[] = []): Promise<unknown> {
  const sim = await s.simulateTransaction(await build(s, source, contractId, fn, args));
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${fn}: ${sim.error.split("\n")[0]}`);
  return sim.result ? scValToNative(sim.result.retval) : undefined;
}

export interface Sent {
  hash: string;
  ledger: number;
}

export async function submit(s: rpc.Server, tx: Transaction, label: string): Promise<Sent> {
  const sent = await s.sendTransaction(tx);
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") throw new Error(`${label}: the network did not accept the transaction (${sent.status})`);
  const done = await s.pollTransaction(sent.hash, { attempts: 30, sleepStrategy: () => 1000 });
  if (done.status !== "SUCCESS") throw new Error(`${label}: transaction ${sent.hash} ${done.status === "FAILED" ? "failed" : "not confirmed yet"}`);
  return { hash: sent.hash, ledger: done.ledger };
}

/** Call a contract function as `signer` (which also gives its `require_auth`). */
export async function invoke(s: rpc.Server, signer: Keypair, contractId: string, fn: string, args: xdr.ScVal[]): Promise<Sent> {
  const tx = await s.prepareTransaction(await build(s, signer.publicKey(), contractId, fn, args));
  tx.sign(signer);
  return submit(s, tx, fn);
}
