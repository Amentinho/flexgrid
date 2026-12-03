# Prompt 01 — kickoff (to Claude Code)

The project owner's opening brief, lightly condensed. Time-budget and timeline wording removed per repo rules.

> Build a hackathon project from scratch for ETHGlobal "Agentic Markets". Commit early and often with small, meaningful commits. Get a working end-to-end slice first, polish later.
>
> **Project:** a flexibility market for energy demand (working name FLEXGRID). When the grid is stressed or dirty at certain hours, some loads can shift; agents compete to be paid for shifting.
>
> **Agents:** a grid agent posts a need ("reduce 40 kW between hour X and Y, paying up to P"). 3–4 flexible-load agents (EV charger, heat pump, water heater, small workshop), each with an owner mandate (comfort limits, deadlines) and a private cost of shifting; they bid accordingly and must never break their mandate.
>
> **Mechanics:** reverse auction picking the cheapest set of bids covering the need. Before/after meter readings from a simulated, seeded, deterministic simulator, clearly labelled. Payment only on verified reduction; failing loads penalized. Every bid, award, delivery and penalty logged to Hedera Consensus Service. Settlement with an HTS fungible token (or HBAR) on testnet — propose the simplest design that makes payment-on-verified-delivery real. Agents use an LLM plus guardrails and react to live data (carbon intensity, price, weather) with recorded fallback.
>
> **Identity (ENS):** community name with each agent as a subname (fleet subtree) on Sepolia; per-agent records (mandate, MCP/A2A endpoint, Hedera account, payment preferences); use ENSv2 features such as Enhanced Access Control if available; retire the subname of an agent that fails repeatedly. Read ENSIP-25, 26, 28, 31, ENSv2 overview and ens-cli first and report feasibility honestly.
>
> **Prizes:** Hedera "Smartest DeFi Agent" (agent decides and executes a DeFi action on Hedera; README with setup/architecture/decision logic; ≤5 min video; bonus for live data, guardrails/human approval, HCS audit trail, multi-agent, x402, on-chain agent identity). ENS "Best Integration of AI Agents with ENSv2" (ENS must materially improve identity/discoverability; names resolve; no hard-coded values; working live demo link). ETHGlobal rules: 2–4 min video in own voice; document AI usage; keep spec/prompt/planning artifacts in repo.
>
> **Optional phase 2:** ParticleCS Bloxchain "Best Governed Agentic App" — only after the Hedera + ENS slice works. First report which networks have official deployments and whether Hedera EVM is possible. Intended use: grid agent's payout account as a governed Account (allowed vs rejected payout on-chain).
>
> **Workflow:** check Hedera docs via the hedera-docs MCP before Hedera code and add a docs instruction to CLAUDE.md; read ENS and Hedera docs, then write SPEC.md (architecture, agent rules, data flow, token design, ENS record layout, risks, checklist) and show it before coding; build in vertical slices (Hedera → simulator/auction → agents → ENS → UI → deploy); keep secrets out of git; test auction and verification/penalty logic; keep docs/ with prompts and planning notes; no dates in committed files; don't invent API details; plan a 3-minute demo in the README.
>
> Start with steps 1 and 2.
