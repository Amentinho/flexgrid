# Submission checklist

What each prize asks for, and where the project stands. ✅ done · ⏳ to do before submitting · ✗ not done (by choice).

## Hedera — "Smartest DeFi Agent"

| Requirement | Status | Where |
|---|---|---|
| An agent decides and executes a DeFi action on Hedera | ✅ | Load agents decide bids and lock their own bond through the Agent Kit; escrow settles or forfeits in HTS |
| README: setup, architecture, decision logic | ✅ | `README.md` (Run it yourself, Architecture, Decision logic of a load agent) |
| Video, at most 5 minutes | ⏳ | Plan in `docs/demo-plan.md` |
| Bonus: live data | ✅ | Red Eléctrica prices, demand and CO2; Open-Meteo |
| Bonus: guardrails / human approval | ✅ | Code guardrails, Agent Kit policies, 2-of-2 vault released by a scheduled transaction |
| Bonus: HCS audit trail | ✅ | Topic `0.0.11731671`; the dashboard is rebuilt from it |
| Bonus: multi-agent | ✅ | Grid agent and four load agents |
| Bonus: on-chain agent identity | ✅ | Hedera account per agent; same key owns its ENS name |
| Bonus: x402 | ✗ | Not used |

The Hedera validator skill (`hedera-dev/hedera-skills`, hackathon-helper/validate-submission) scores innovation, feasibility, execution, integration, validation, success and pitch. Integration is the strongest point (HTS, HCS, Schedule Service, Agent Kit with policies and hooks, mirror node). Feasibility and success are covered by the README's business model, Hedera usage figures and roadmap. There is no external user validation: say so plainly if asked.

## ENS — "Best Integration of AI Agents with ENSv2"

| Requirement | Status | Where |
|---|---|---|
| ENS materially improves identity or discoverability | ✅ | Fleet record decides who bids; agents write their own status; prune and readmit change the names on-chain |
| Names resolve | ✅ | `flexgrid.eth` and five subnames on Sepolia (ENSv2), read through the Universal Resolver |
| No hard-coded values | ✅ | Agent accounts, mandates and status come from ENS records; contract addresses come from the ENSv2 deployment files and can be overridden by env |
| Working live demo link | ✅ | https://flexgrid-ashy.vercel.app, published as `agent-endpoint[web]` on `flexgrid.eth` |

## Bloxchain — "Best Governed Agentic App" (optional)

| Requirement | Status | Where |
|---|---|---|
| Agent acts through a governed account | ✅ | Grid agent requests rewards from a BasicAccount minted from the official factory on Sepolia |
| Allowed vs rejected shown on-chain | ✅ | Allowlist = ENS fleet; a reward to a non-allowlisted address reverts `TargetNotWhitelisted` (dashboard "Try to pay …", `npm run blox:setup -- --smoke`) |
| Human approval | ✅ | Owner signs each release on the dashboard; broadcaster submits; recovery is the project owner's wallet |
| Show it in the video | ⏳ | `docs/demo-plan.md`, governed payouts scene |
| Builder feedback | ⏳ | No feedback form URL found in the docs; GitHub Issues/Discussions are the documented channel |

## ETHGlobal

| Requirement | Status | Where |
|---|---|---|
| Video, 2–4 minutes, in your own voice | ⏳ | `docs/demo-plan.md` (≈3½ min) |
| AI usage documented | ✅ | README "AI usage" |
| Spec, prompts and planning kept in the repo | ✅ | `SPEC.md`, `docs/prompts/`, `docs/research/` |
| Public repository | ✅ | github.com/Amentinho/flexgrid |
| Simulated parts labelled | ✅ | Dashboard badges, README, HCS `source: "simulated-meter"` |
