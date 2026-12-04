import {
  type Client,
  type PrivateKey,
  ScheduleCreateTransaction,
  ScheduleId,
  ScheduleInfoQuery,
  ScheduleSignTransaction,
  Timestamp,
  TransactionReceiptQuery,
  TransferTransaction,
} from "@hiero-ledger/sdk";
import type { Transfer } from "./escrow";

/**
 * Large payouts leave the 2-of-2 vault only through a scheduled transfer (Hedera Schedule
 * Service). The settlement service creates the schedule and signs as the first key; it stays
 * pending on-chain until the human approver signs, then executes. Both signatures are public.
 */

export const APPROVAL_WINDOW_SECONDS = 24 * 3600; // max allowed by the network is 62 days

export interface PendingRelease {
  scheduleId: string;
  scheduledTxId: string;
  createTxId: string;
}

/** `client` operator pays the fee; `settlementKey` is the vault's first key and signs now. */
export async function scheduleRelease(
  client: Client,
  tokenId: string,
  t: Transfer,
  settlementKey: PrivateKey,
  now = new Date(),
): Promise<PendingRelease> {
  const inner = new TransferTransaction()
    .addTokenTransfer(tokenId, t.from, -t.units)
    .addTokenTransfer(tokenId, t.to, t.units)
    .setTransactionMemo(t.memo.slice(0, 100));
  const create = await new ScheduleCreateTransaction()
    .setScheduledTransaction(inner)
    .setScheduleMemo(`${t.memo} (needs approval)`.slice(0, 100))
    .setAdminKey(settlementKey.publicKey) // lets the market cancel a rejected payout
    .setExpirationTime(Timestamp.fromDate(new Date(now.getTime() + APPROVAL_WINDOW_SECONDS * 1000)))
    .freezeWith(client)
    .sign(settlementKey);
  const resp = await create.execute(client);
  const receipt = await resp.getReceipt(client);
  return {
    scheduleId: receipt.scheduleId!.toString(),
    scheduledTxId: receipt.scheduledTransactionId!.toString(),
    createTxId: resp.transactionId.toString(),
  };
}

export interface ScheduleState {
  scheduledTxId: string | null;
  executed: boolean;
  deleted: boolean;
  expiresAt: Date | null;
}

export async function scheduleState(client: Client, scheduleId: string): Promise<ScheduleState> {
  const info = await new ScheduleInfoQuery().setScheduleId(ScheduleId.fromString(scheduleId)).execute(client);
  return { scheduledTxId: info.scheduledTransactionId?.toString() ?? null, executed: info.executed !== null, deleted: info.deleted !== null, expiresAt: info.expirationTime?.toDate() ?? null };
}

export interface ApprovalResult {
  signTxId: string;
  scheduledTxId: string | null;
  executed: boolean;
  /** Status of the transfer the schedule ran, once executed (e.g. SUCCESS). */
  innerStatus?: string;
}

/** The approver's signature. If it completes the 2-of-2, the network runs the transfer at once. */
export async function approveRelease(client: Client, scheduleId: string, approverKey: PrivateKey): Promise<ApprovalResult> {
  const sign = await new ScheduleSignTransaction().setScheduleId(ScheduleId.fromString(scheduleId)).freezeWith(client).sign(approverKey);
  const resp = await sign.execute(client);
  await resp.getReceipt(client);
  const state = await scheduleState(client, scheduleId);
  let innerStatus: string | undefined;
  if (state.executed && state.scheduledTxId) {
    const r = await new TransactionReceiptQuery().setTransactionId(state.scheduledTxId).execute(client);
    innerStatus = r.status.toString();
  }
  return { signTxId: resp.transactionId.toString(), scheduledTxId: state.scheduledTxId, executed: state.executed, innerStatus };
}
