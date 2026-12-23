# Hedera submission self-review

Scored with Hedera's official validator skill ([`hedera-dev/hedera-skills`](https://github.com/hedera-dev/hedera-skills), `plugins/hackathon-helper/skills/validate-submission`) and its judging rubric. This is a self-assessment from the repository and the live demo; the judges decide.

## Project summary

- **Name:** FLEXGRID
- **Description:** AI agents sell household and small-business energy flexibility to the grid in a reverse auction; a smart contract pays only for verified delivery; every step is logged to HCS.
- **Tech stack:** TypeScript, Next.js, `@hiero-ledger/sdk`, Hedera Agent Kit, Solidity (solc), viem, vitest.
- **Hedera services used:** HTS (FLEX token), HCS (audit log and only database), smart contract calling the HTS system contract (`0x167`), PRNG, Schedule Service (fallback vault), Agent Kit with custom policies and hooks, mirror node, JSON-RPC relay.

## Scorecard

| Section | Score | Weight | Weighted | Key finding |
|---|---|---|---|---|
| Innovation | 4/5 | 10% | 2.8 | Agent-run flexibility market with pay-on-verified-delivery and ENS-based reputation; not a clone of an existing Hedera platform |
| Feasibility | 4/5 | 10% | 2.8 | Lean Canvas, business model, sourced market data and the case for a shared ledger in `docs/business-model.md` |
| Execution | 4/5 | 20% | 5.6 | Working end to end on testnet, open demo, 150 tests and CI, design decisions, roadmap and GTM documented; a round takes 1–2 minutes |
| Integration | 4/5 | 15% | 4.2 | Several services used where the market needs them (contract + HTS system contract, HCS as database, PRNG for the meter); no Hedera ecosystem partner (wallet, DEX) |
| Validation | 1/5 | 15% | 1.05 | Feedback form and validation log exist, but no external testers yet |
| Success | 3/5 | 20% | 4.2 | One Hedera account per device; measured per-round footprint and a scale model; testnet only, no users yet |
| Pitch | 3/5 | 10% | 2.1 | Clear README with cited data and demo script; video not recorded yet |
| **Total** | **23/35** | | **22.75** | |

**Estimated grade: 65%** (before this review: about 63%; feasibility moved from 3 to 4).

## Top improvements, ranked by score impact

1. **External validation (15%).** Get 3–5 people outside the team to run a round and fill in the feedback form; record them in [`validation.md`](validation.md) with what changed. 1 → 3 is about **+6 points**. Effort: moderate, and only the team can do it.
2. **Pitch video (10%).** A clear 3–4 minute video with the problem, the cited numbers, a live round and Hedera's role. 3 → 4 is about **+2 points**. Effort: moderate.
3. **Claude deciding the bids on the live site.** Not scored directly, but every bid on the live site currently says `fallback`, which undercuts the "smartest agent" story (Execution, Pitch). Effort: quick (add `ANTHROPIC_API_KEY` on Vercel).
4. **Hedera ecosystem partner (15%).** For example, device owners connect HashPack to approve large payouts with their own wallet. 4 → 5 is about **+3 points**. Effort: significant.
5. **Success evidence (20%).** Any real pilot interest (a retailer, aggregator or device-owner group willing to try it) turns the scale model into traction. Effort: significant.

## What changed because of this review

- [`docs/business-model.md`](business-model.md): Lean Canvas, go-to-market, feedback cycles, why it needs a shared ledger, sourced market data, measured network-impact model.
- README: why-now with sources, current per-round Hedera footprint, key design decisions, go-to-market.
- CI on GitHub Actions (type check + tests).
- Feedback: a GitHub issue form linked from the dashboard header, and [`validation.md`](validation.md) to record results.
