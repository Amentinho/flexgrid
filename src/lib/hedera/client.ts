import { Client } from "@hiero-ledger/sdk";
import type { HederaSigner } from "./config";

/**
 * A client whose operator is the given account: that account pays the fee and
 * signs. Each agent uses its own client, so its actions are its own on-chain.
 */
export function clientFor(network: string, signer: HederaSigner): Client {
  const client =
    network === "mainnet"
      ? Client.forMainnet()
      : network === "previewnet"
        ? Client.forPreviewnet()
        : Client.forTestnet();
  return client.setOperator(signer.accountId, signer.key);
}
