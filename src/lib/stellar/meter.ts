/**
 * The SIMULATED meter's signature. Each account's device has its own ed25519 key; the contract holds the public
 * half and pays only for readings it signed. There is no meter hardware: THE DEMO SERVER HOLDS EVERY METER KEY,
 * derived from one secret, so a signature here shows the mechanism, not an independent measurement.
 */
import { Address, Keypair, StrKey, hash, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { PASSPHRASE } from "./config";

export const meterKey = (secret: string, account: string) => Keypair.fromRawEd25519Seed(hash(Buffer.from(`flexgrid-meter:${secret}:${account}`)));

export const meterPublicKey = (secret: string, account: string) => Buffer.from(meterKey(secret, account).rawPublicKey());

export interface Reading {
  normalWh: bigint;
  usedWh: bigint;
  signature: Buffer;
}

export interface ReadingFor {
  contractId: string;
  round: bigint;
  account: string;
  device: string;
  normalWh: bigint;
  usedWh: bigint;
}

const u64 = (v: bigint) => nativeToScVal(v, { type: "u64" });

/** The bytes the contract verifies (`reading_message`). Naming the network, contract and round stops replays. */
export function readingMessage(r: ReadingFor, networkId: Buffer = Buffer.from(hash(Buffer.from(PASSPHRASE)))): Buffer {
  return Buffer.from(
    xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("reading"),
      xdr.ScVal.scvBytes(networkId),
      new Address(r.contractId).toScVal(),
      u64(r.round),
      new Address(r.account).toScVal(),
      xdr.ScVal.scvSymbol(r.device),
      u64(r.normalWh),
      u64(r.usedWh),
    ]).toXdr(),
  );
}

export function signReading(secret: string, r: ReadingFor): Reading {
  return { normalWh: r.normalWh, usedWh: r.usedWh, signature: Buffer.from(meterKey(secret, r.account).sign(readingMessage(r))) };
}

/** Check a stored reading against the meter key registered on chain. */
export function verifyReading(publicKey: Buffer, r: ReadingFor, signature: Buffer): boolean {
  return Keypair.fromPublicKey(StrKey.encodeEd25519PublicKey(publicKey)).verify(readingMessage(r), signature);
}
