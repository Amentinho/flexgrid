import { PrngTransaction, type Client } from "@hiero-ledger/sdk";

/** Largest range a PRNG transaction accepts (a positive 32-bit integer). */
export const PRNG_RANGE = 2_147_483_647;

/**
 * A pseudorandom number from the Hedera network (HIP-351): a PrngTransaction with a range returns a number in
 * [0, range) in its transaction record. Anyone can look the transaction up and see the same number.
 */
export async function hederaRandom(client: Client): Promise<{ value: number; tx: string }> {
  const resp = await new PrngTransaction().setRange(PRNG_RANGE).execute(client);
  const record = await resp.getRecord(client);
  if (record.prngNumber === null || record.prngNumber === undefined) throw new Error("the PRNG transaction record has no number");
  return { value: record.prngNumber, tx: resp.transactionId.toString() };
}
