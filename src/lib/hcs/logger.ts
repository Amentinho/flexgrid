import { TopicMessageSubmitTransaction, type Client } from "@hiero-ledger/sdk";
import { encodeEvent, type FlexEvent } from "./events";

export interface LogReceipt {
  txId: string;
  seq: number | null;
}

/**
 * Submit one audit event to the HCS topic. The client's operator must hold the
 * topic's submit key (the market operator), so only the market can write while
 * anyone can read the topic through the mirror node.
 */
export async function logEvent(client: Client, topicId: string, event: FlexEvent): Promise<LogReceipt> {
  const message = encodeEvent(event);
  const resp = await new TopicMessageSubmitTransaction()
    .setTopicId(topicId)
    .setMessage(message)
    .execute(client);
  const receipt = await resp.getReceipt(client);
  const seq = receipt.topicSequenceNumber;
  return {
    txId: resp.transactionId.toString(),
    seq: seq == null ? null : Number(seq.toString()),
  };
}
