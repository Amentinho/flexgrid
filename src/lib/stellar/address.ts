/**
 * The address of a contract created by `deployer` with `salt`. A household wallet's salt is the hash of its
 * passkey's credential id, so the passkey alone is enough to find the wallet again: no indexer, no events.
 */
import { Address, StrKey, hash, xdr } from "@stellar/stellar-sdk";
import { PASSPHRASE } from "./config";

export function contractAddress(preimage: xdr.ContractIdPreimage): string {
  const full = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({ networkId: hash(Buffer.from(PASSPHRASE)), contractIdPreimage: preimage }));
  return StrKey.encodeContract(hash(Buffer.from(full.toXdr())));
}

export function walletAddress(deployer: string, credentialId: Uint8Array): string {
  return contractAddress(
    xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: Address.fromString(deployer).toScAddress(), salt: hash(Buffer.from(credentialId)) })),
  );
}
