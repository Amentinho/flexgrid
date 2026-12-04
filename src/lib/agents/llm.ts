import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { bidDecisionSchema, type BidLLM } from "./bidder";

/**
 * Claude-backed bidder. Structured output guarantees the decision shape; guardrails in
 * bidder.ts still re-check every number. Any failure (no key, refusal, timeout, rate
 * limit) throws, and decideBid falls back to the rule-based bid.
 */

export const DEFAULT_MODEL = "claude-opus-5-5";

export interface ClaudeBidderOptions {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  client?: Anthropic;
}

/** Returns null when no API key is configured, so callers use the fallback without trying. */
export function claudeBidder(opts: ClaudeBidderOptions = {}): BidLLM | null {
  const apiKey = opts.apiKey ?? process.env.ANTHROPIC_API_KEY;
  if (!opts.client && !apiKey) return null;
  const client = opts.client ?? new Anthropic({ apiKey, maxRetries: 1 });
  const model = opts.model ?? process.env.LLM_MODEL ?? DEFAULT_MODEL;
  const timeout = opts.timeoutMs ?? 30_000;

  return async ({ system, user }) => {
    const res = await client.beta.messages.parse(
      {
        model,
        max_tokens: 2000,
        system,
        messages: [{ role: "user", content: user }],
        output_config: { effort: "low", format: betaZodOutputFormat(bidDecisionSchema) },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      },
      { timeout },
    );
    if (res.stop_reason === "refusal") throw new Error("model refused to bid");
    if (!res.parsed_output) throw new Error(`no structured output (stop_reason ${res.stop_reason})`);
    return { decision: res.parsed_output, model: res.model };
  };
}
