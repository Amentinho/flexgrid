# Notes: Hedera "AI skills for hackathon builders" workshop

Source: Hedera's builder workshop video "Hedera x Claude Code: AI Skills for Hackathon Builders" (YouTube id `gzg_HugeUF4`). The video page itself could not be read by a fetcher (title only), so these notes come from the transcript plus the official links checked below.

## Tools recommended

| Tool | What it is | Official source (checked) | Our use |
|---|---|---|---|
| Hedera skills | Claude Code plugin marketplace of skills (HTS, HCS, x402, Agent Kit plugins/hooks/policies, schedule service, oracles, cross-chain, hackathon PRD + submission validator) | github.com/hedera-dev/hedera-skills (`/plugin marketplace add hedera-dev/hedera-skills`, or `npx skills add hedera-dev/hedera-skills`) | Read the HTS, HCS, Agent Kit policy and submission-validator skills; slice (a) code matches the HTS/HCS skills |
| Hedera Docs MCP | Remote MCP server that searches/reads docs.hedera.com | `https://docs.hedera.com/mcp`, Streamable HTTP, no auth (docs.hedera.com/learn/getting-started/mcp-setup) | Should be connected for future sessions |
| Scaffold HBAR | `npx scaffold-hbar` CLI: Next.js + Foundry/Hardhat templates, WalletConnect, skills + docs MCP preinstalled; community templates by GitHub URL; "Hedera finance" templates | docs.hedera.com/solutions/tools/scaffold-hbar | Not adopted: our scaffold already exists. WalletConnect would matter only if a human must sign in-browser |
| Hedera harness | Claude Code plugin: generator/evaluator loop driven by a spec; the evaluator clicks through the app with Playwright | `hedera-harness` plugin in hedera-skills | Not adopted for building (we build in reviewed slices); the evaluator idea is worth reusing to test the UI |

Docs tip: any docs.hedera.com page is available as markdown by appending `.md`; `https://docs.hedera.com/llms.txt` indexes the site.

## What the judges said they look for

- **Novelty**: "can only be done because of AI and agentic reasoning", not a port of an existing protocol from another chain.
- **Hedera must play an important role**, but multi-chain is fine (our ENS-on-Sepolia + settlement-on-Hedera split is acceptable).
- **Doesn't have to be DeFi**: on-chain agents in other domains are fine for the smartest-agent track.
- **Real activity beats demos**: aim for real usage; testnet is the minimum, mainnet is a positive signal. They inspect transaction patterns (same or related accounts, timing) to spot gamed volume and paper trades.
- The Hedera Schedule Service (on-chain scheduled transactions) was highlighted as a unique Hedera feature.

## Judging rubric (from the `validate-submission` skill)

| Criterion | Weight | What moves the score |
|---|---|---|
| Execution | 20% | working MVP, tests, polished UI, README/architecture docs, documented design decisions, roadmap, go-to-market |
| Success | 20% | drives Hedera account creation, meaningful TPS, new audiences; network impact estimated |
| Integration | 15% | several Hedera services used meaningfully (HTS, HCS, scheduled transactions, contracts…), ecosystem partners, creative usage |
| Validation | 15% | evidence of external user testing / feedback / traction, documented |
| Innovation | 10% | novel, explained in README |
| Feasibility | 10% | genuinely needs web3, business model documented |
| Pitch | 10% | problem/solution clear, metrics cited, Hedera's role clear, demo script |

## Changes this triggers in our plan (reflected in SPEC.md)

1. **Agent Kit policies as on-path guardrails.** Load agents post their bond with the Agent Kit `transfer_fungible_token` tool, wrapped in custom `AbstractPolicy` subclasses (only the escrow account may receive; amount ≤ mandate's max bond), plus `MaxRecipientsPolicy(1)`. A hook (the `agent-kit-hook` skill) mirrors each tool call into the HCS audit log. Policies only fire for tools that extend `BaseTool` — check that the transfer tool does.
2. **Scheduled transactions become a core item, not a stretch**: a third Hedera service, used for the human approval of large payouts (the scheduled transfer runs only once the approver signs).
3. **README must cover** business model, go-to-market, a roadmap, network-impact estimate (accounts created per household/device, transactions per auction round), and a Validation section with real feedback.
4. **Validation evidence**: have a few people try the live link and record their feedback in `docs/validation.md`.
5. **Run the `validate-submission` skill** before submitting.
