import type { Client } from "@hiero-ledger/sdk";
import { AbstractPolicy, AgentMode, HederaAgentAPI } from "@hashgraph/hedera-agent-kit";
import { HcsAuditTrailHook } from "@hashgraph/hedera-agent-kit/hooks";
import { TRANSFER_FUNGIBLE_TOKEN_TOOL, transferFungibleTokenTool } from "@hashgraph/hedera-agent-kit/plugins";
import { MaxRecipientsPolicy } from "@hashgraph/hedera-agent-kit/policies";
import { FLEX_DECIMALS, fromUnits } from "../hedera/escrow";

/**
 * The winning agent locks its performance bond itself, through the Hedera Agent Kit's
 * transfer_fungible_token tool. Policies run inside the kit before anything is signed:
 *  - EscrowOnlyBondPolicy: FLEX only, escrow is the only recipient, at most the owner's bond cap;
 *  - MaxRecipientsPolicy(1): kit-provided, one recipient per transfer;
 *  - HcsAuditTrailHook: kit-provided, writes the tool call to the market's HCS topic.
 */

export const BOND_TOOL = TRANSFER_FUNGIBLE_TOKEN_TOOL;

type Amount = { toString(): string } | number;
interface TokenLeg {
  tokenId?: string;
  accountId: { toString(): string } | string;
  amount: Amount;
}

export interface BondRules {
  tokenId: string;
  escrowAccountId: string;
  maxBondUnits: bigint;
}

/** Why a normalised transfer breaks the bond rules, or null if it is fine. Exported for tests. */
export function bondViolation(params: { tokenId?: string; tokenTransfers?: TokenLeg[] }, rules: BondRules): string | null {
  if (params.tokenId !== rules.tokenId) return `token ${params.tokenId} is not FLEX`;
  const credits = (params.tokenTransfers ?? []).filter((t) => BigInt(t.amount.toString()) > 0n);
  if (credits.length !== 1) return `expected exactly one recipient, got ${credits.length}`;
  const to = credits[0].accountId.toString();
  if (to !== rules.escrowAccountId) return `recipient ${to} is not the escrow`;
  const units = BigInt(credits[0].amount.toString());
  if (units > rules.maxBondUnits) return `bond ${fromUnits(units)} exceeds the cap ${fromUnits(rules.maxBondUnits)}`;
  return null;
}

export class EscrowOnlyBondPolicy extends AbstractPolicy {
  name = "Escrow-only bond policy";
  description: string;
  relevantTools = [BOND_TOOL];
  lastViolation: string | null = null;

  constructor(private rules: BondRules) {
    super();
    this.description = `FLEX transfers may only go to escrow ${rules.escrowAccountId}, at most ${fromUnits(rules.maxBondUnits)} FLEX`;
  }

  protected shouldBlockPostParamsNormalization(params: { normalisedParams: unknown }, method: string): boolean {
    if (!this.relevantTools.includes(method)) return false;
    this.lastViolation = bondViolation(params.normalisedParams as Parameters<typeof bondViolation>[0], this.rules);
    return this.lastViolation !== null;
  }
}

export interface LockBondInput extends BondRules {
  /** Client whose operator is the agent: the kit signs the transfer with the agent's own key. */
  agentClient: Client;
  agentAccountId: string;
  amountUnits: bigint;
  memo: string;
  /** Market topic for the kit's audit hook; the client must hold the topic's submit key. */
  audit?: { topicId: string; client: Client };
}

export interface LockBondResult {
  ok: boolean;
  txId?: string;
  error?: string;
}

/** Build the kit with our policies; split out so tests can run a blocked call offline. */
export function bondAgentApi(input: Omit<LockBondInput, "amountUnits" | "memo">): { api: HederaAgentAPI; policy: EscrowOnlyBondPolicy } {
  const policy = new EscrowOnlyBondPolicy(input);
  const hooks = [policy, new MaxRecipientsPolicy(1)] as unknown[];
  if (input.audit) hooks.push(new HcsAuditTrailHook([BOND_TOOL], input.audit.topicId, input.audit.client));
  const context = { accountId: input.agentAccountId, mode: AgentMode.AUTONOMOUS, hooks } as ConstructorParameters<typeof HederaAgentAPI>[1];
  const api = new HederaAgentAPI(input.agentClient, context, [transferFungibleTokenTool(context!)]);
  return { api, policy };
}

export async function lockBond(input: LockBondInput): Promise<LockBondResult> {
  const { api } = bondAgentApi(input);
  const out = JSON.parse(
    await api.run(BOND_TOOL, {
      tokenId: input.tokenId,
      transfers: [{ accountId: input.escrowAccountId, amount: Number(input.amountUnits) / 10 ** FLEX_DECIMALS }],
      transactionMemo: input.memo,
    }),
  ) as { raw?: { status?: string; transactionId?: string; error?: string } };
  const raw = out.raw ?? {};
  if (raw.status === "SUCCESS" && raw.transactionId) return { ok: true, txId: raw.transactionId };
  return { ok: false, txId: raw.transactionId || undefined, error: raw.error ?? `status ${raw.status}` };
}
