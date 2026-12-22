/** Thin Soroban RPC helpers: read a contract function, or sign and send one and wait for it. */
import { Address, BASE_FEE, Contract, Keypair, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr, type Transaction } from "@stellar/stellar-sdk";
import { PASSPHRASE } from "./config";

const struct = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })),
  );

export const sc = {
  address: (a: string) => new Address(a).toScVal(),
  u64: (v: bigint) => nativeToScVal(v, { type: "u64" }),
  i128: (v: bigint) => nativeToScVal(v, { type: "i128" }),
  symbol: (v: string) => nativeToScVal(v, { type: "symbol" }),
  bool: (v: boolean) => xdr.ScVal.scvBool(v),
  bytes: (v: Buffer) => xdr.ScVal.scvBytes(v),
  /** `Vec<Reading>` */
  readings: (r: { normalWh: bigint; usedWh: bigint; signature: Buffer }[]) =>
    xdr.ScVal.scvVec(r.map((x) => struct({ normal_wh: sc.u64(x.normalWh), signature: sc.bytes(x.signature), used_wh: sc.u64(x.usedWh) }))),
  /** `Vec<Offer>`. A contract struct is a map with its field names in alphabetical order. */
  offers: (o: { account: string; pricePerKWh: bigint; committedWh: bigint }[]) =>
    xdr.ScVal.scvVec(o.map((x) => struct({ account: sc.address(x.account), committed_wh: sc.u64(x.committedWh), price_per_kwh: sc.i128(x.pricePerKWh) }))),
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
  /** What the contract function returned. */
  value?: unknown;
}

export async function submit(s: rpc.Server, tx: Transaction, label: string): Promise<Sent> {
  const sent = await s.sendTransaction(tx);
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") throw new Error(`${label}: the network did not accept the transaction (${sent.status})`);
  const done = await s.pollTransaction(sent.hash, { attempts: 30, sleepStrategy: () => 1000 });
  if (done.status !== "SUCCESS") throw new Error(`${label}: transaction ${sent.hash} ${done.status === "FAILED" ? "failed" : "not confirmed yet"}`);
  return { hash: sent.hash, ledger: done.ledger, value: done.returnValue ? scValToNative(done.returnValue) : undefined };
}

/** Call a contract function as `signer` (which also gives its `require_auth`). */
export async function invoke(s: rpc.Server, signer: Keypair, contractId: string, fn: string, args: xdr.ScVal[]): Promise<Sent> {
  const tx = await s.prepareTransaction(await build(s, signer.publicKey(), contractId, fn, args));
  tx.sign(signer);
  return submit(s, tx, fn);
}
