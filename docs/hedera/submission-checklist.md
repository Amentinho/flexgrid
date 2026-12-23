# Submission checklist

What each prize asks for, and where the project stands. ✅ done · ⏳ to do before submitting · ✗ not done (by choice).

## Hedera — "Smartest DeFi Agent"

| Requirement | Status | Where |
|---|---|---|
| An agent decides and executes a DeFi action on Hedera | ✅ | Load agents decide bids and authorise their own bond through the Agent Kit; the FlexEscrow smart contract (`0.0.11748407`) settles or forfeits in HTS |
| README: setup, architecture, decision logic | ✅ | `README.md` (Run it yourself, Architecture, Decision logic of a load agent) |
| Video, at most 5 minutes | ⏳ | Plan in `docs/demo-plan.md` |
| Bonus: live data | ✅ | Red Eléctrica prices, demand and CO2; Open-Meteo |
| Bonus: guardrails / human approval | ✅ | Code guardrails, Agent Kit policies, large releases held in the contract until the approver calls `approve()` (scheduled-transaction vault in the fallback mode) |
| Bonus: HCS audit trail | ✅ | Topic `0.0.11731671`; the dashboard is rebuilt from it |
| Bonus: multi-agent | ✅ | Grid agent and four load agents |
| Bonus: on-chain agent identity | ✅ | Hedera account per agent; same key owns its ENS name |
| Bonus: x402 | ✗ | Not used |

The Hedera validator skill (`hedera-dev/hedera-skills`, hackathon-helper/validate-submission) scores innovation, feasibility, execution, integration, validation, success and pitch. Integration is the strongest point (HTS, HCS, smart contract calling the HTS system contract, PRNG, Schedule Service, Agent Kit with policies and hooks, mirror node, JSON-RPC relay). Feasibility and success are covered by the README's business model, Hedera usage figures and roadmap. Self-review with that skill: [`hedera-scorecard.md`](hedera-scorecard.md) (about 65%). The biggest remaining gap is external validation: get a few testers to use the [feedback form](https://github.com/Amentinho/flexgrid/issues/new?template=feedback.yml) and record them in [`validation.md`](validation.md).

## ENS — "Best Integration of AI Agents with ENSv2"

| Requirement | Status | Where |
|---|---|---|
| ENS materially improves identity or discoverability | ✅ | Fleet record decides who bids; agents write their own status; prune and readmit change the names on-chain |
| Names resolve | ✅ | `flexgrid.eth` and five subnames on Sepolia (ENSv2), read through the Universal Resolver |
| No hard-coded values | ✅ | Agent accounts, mandates and status come from ENS records; contract addresses come from the ENSv2 deployment files and can be overridden by env |
| Working live demo link | ✅ | https://flexgrid-ashy.vercel.app (open demo: judges can run rounds), published as `agent-endpoint[web]` on `flexgrid.eth` |

## Bloxchain — "Best Governed Agentic App"

| Requirement | Status | Where |
|---|---|---|
| Latest public `@bloxchain/contracts` and `@bloxchain/sdk`, current official addresses | ✅ | 2.0.0 and 2.0.2 (latest on npm); addresses from the package catalog, identical to the GitHub `official-deployed-addresses.json` |
| Officially supported network, at least one governed Account | ✅ | Sepolia, account `0x202dbA…04B5` |
| Public repo with setup, architecture, explorer/tx links | ✅ | README "Governed payouts" (proof table), "Run it yourself", "Architecture" |
| Video, 2–4 min, an allowed and a rejected action enforced on-chain | ⏳ | `docs/demo-plan.md`, governed payouts scene |
| Root-level `FEEDBACK.md` | ✅ | [`FEEDBACK.md`](../../FEEDBACK.md) |
| Builder Feedback Form completed (repo URL + link to `FEEDBACK.md`) | ✅ | Submitted by the project owner |
| Form completion noted in the submission write-up | ⏳ | Add one line to the ETHGlobal submission text once the form is sent |

## ETHGlobal

| Requirement | Status | Where |
|---|---|---|
| Video, 2–4 minutes, in your own voice | ⏳ | `docs/demo-plan.md` (≈3½ min) |
| AI usage documented | ✅ | README "AI usage" |
| Spec, prompts and planning kept in the repo | ✅ | `SPEC.md`, `docs/prompts/`, `docs/research/` |
| Public repository | ✅ | github.com/Amentinho/flexgrid |
| Simulated parts labelled | ✅ | Dashboard badges, README, HCS `source: "simulated-meter"` |
