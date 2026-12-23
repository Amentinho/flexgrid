# FLEXGRID on Hedera, ENS and Bloxchain (earlier work)

This is the README of the earlier version, kept for reference. The current project is described in the [main README](../../README.md).


When the Spanish grid is at its most expensive hour, some electricity use can wait: an EV can pause charging, a heat pump can coast, a water heater can hold. FLEXGRID is a market where a **grid agent** buys that flexibility and **load agents** compete to sell it. Agents bid in a reverse auction, the winners lock a bond and shed load, and they are paid in an HTS token **only if the reduction is verified**. Agents that keep failing lose their ENS name and their place in the market.

- **Live demo:** [https://flexgrid-ashy.vercel.app](https://flexgrid-ashy.vercel.app) (open demo: anyone can run a round, with rate limits; also published in ENS as `agent-endpoint[web]` on `flexgrid.eth`)
- **Hedera testnet:** FLEX token [`0.0.11731669`](https://hashscan.io/testnet/token/0.0.11731669) · audit log (HCS topic) [`0.0.11731671`](https://hashscan.io/testnet/topic/0.0.11731671) · escrow smart contract [`0.0.11748407`](https://hashscan.io/testnet/contract/0.0.11748407)
- **ENS (Sepolia, ENSv2):** `flexgrid.eth` with one subname per agent, on the current ENSv2 contracts (registry [`0x67b7…4b43`](https://sepolia.etherscan.io/address/0x67b728a792e789a8978b30cf1b3b641f19354b43) from `ensdomains/contracts-v2`). Every ENS write is a transaction from the [ENS operator](https://sepolia.etherscan.io/address/0x810B35B8981Af88af470162D1E6D8b26F1ba0f85); a live proof page per name, read straight from the contracts with every contract linked on Etherscan: [`/ens/flexgrid.eth`](https://flexgrid-ashy.vercel.app/ens/flexgrid.eth), [`/ens/ev.flexgrid.eth`](https://flexgrid-ashy.vercel.app/ens/ev.flexgrid.eth) (raw JSON: [`/api/agents/ev`](https://flexgrid-ashy.vercel.app/api/agents/ev)). ENS's own Sepolia web apps (app and explorer) don't list names on these contracts yet and show `flexgrid.eth` as available, so use the links above to check.
- **Bloxchain governed account (Sepolia):** [`0x202dbA086191EB7e91D422f17Ea3c15C185404B5`](https://sepolia.etherscan.io/address/0x202dbA086191EB7e91D422f17Ea3c15C185404B5): rewards only to allowlisted agents, released by a human signature

**Why now.** The EU needs 50% more flexibility by 2030, yet more than 70% of EU households have no dynamic-price contract, so their flexibility never reaches the grid ([ACER](https://www.acer.europa.eu/monitoring/MMR/barriers-demand-response-2025)). Price-responsive heat pumps alone could cut EU peak demand by about 3% by 2030, and up to half of EVs could charge smartly ([Ember](https://ember-energy.org/latest-insights/batteries-and-demand-flexibility-are-ready-to-scale-across-the-eu/)). Business model, Lean Canvas, go-to-market and network-impact model: [`docs/hedera/business-model.md`](business-model.md). Tried the demo? [Give feedback](https://github.com/Amentinho/flexgrid/issues/new?template=feedback.yml).

> **Simulated vs real.** Grid prices, demand, CO2 and weather are **live public data** (Red Eléctrica de España, Open-Meteo), with labelled recorded fallbacks. The **meter readings are SIMULATED**: a simulator models each device minute by minute. Its randomness comes from Hedera's on-chain random number generator (a PRNG transaction, drawn after the bids are locked, so nobody can bid knowing it), and visitors can tick "owner events" (the EV owner leaves early, a long shower) that hit the device during delivery. Every token transfer, HCS message and ENS record is real, on public testnets. FLEX is a test token with no real value; the app treats it as notionally worth €1.

---

## How a round works

1. **The grid agent plans a need.** It reads today's and tomorrow's 15-minute spot prices for peninsular Spain, forecast demand and the daily CO2 intensity, picks the most expensive hour in the next 24 h, and sizes the request: how far that hour sits above the daily average sets the kW; the price spread plus the CO2 avoided (at €80/t) sets the €/kWh it will pay. Posted to HCS as a `need`.
2. **The market invites the fleet listed in ENS.** The parent name's `flexgrid.fleet` record lists who may bid. A pruned agent is not on it, so it is not invited.
3. **Each load agent decides its bid:** feasibility (physics) → decision (Claude, or a rule-based fallback) → guardrails (code). Bids and every guardrail hit go to HCS.
4. **Reverse auction:** the cheapest set of bids that covers the need within the grid's budget wins (exact search; partial fills allowed).
5. **Escrow (a smart contract):** each winner authorises the [FlexEscrow contract](../../contracts/FlexEscrow.sol) to take its bond **itself, through the Hedera Agent Kit**, under a policy that only allows a FLEX allowance to that contract, up to the owner's bond limit. The contract then pulls the bond from the agent and the payment from the grid.
6. **Delivery (SIMULATED meter):** a Hedera PRNG draw seeds the simulator; before/after readings come with the cause of any shortfall ("owner took the car early", "shower forced a reheat"), including visitor-triggered events.
7. **Settlement, decided by the contract:** the settler reports the metered watt-hours and the contract applies its rule: delivered ≥ 90% of the commitment → payment plus bond to the agent; otherwise the bond is forfeited and the payment refunded to the grid. Releases above `APPROVAL_THRESHOLD_FLEX` wait in the contract until the approver calls `approve()` (the **Approve** button). The contract can only send funds back to that position's agent or the grid.
8. **Identity consequences on ENS:** each agent writes its own delivery record to its own name with its own key. An agent with **2 failures in its last 3 awarded rounds is pruned**: its write access is revoked, its subname unregistered and it leaves the fleet record. The operator can **readmit** it later, which re-issues the name and starts its history afresh.

Every step is a message on the HCS topic. The dashboard rebuilds all rounds, balances, histories and pruned agents from that log, with no database.

## The agents

| Agent | Device | Owner mandate (never broken) | Cost of shifting |
|---|---|---|---|
| `grid.flexgrid.eth` | buyer | at most €10 per round; large payouts need human approval | — |
| `ev.flexgrid.eth` | 11 kW charger | car charged to target by the deadline | €0.03/kWh |
| `heatpump.flexgrid.eth` | 5 kW heat pump | room stays in its comfort band (real Barcelona outdoor temperature) | €0.06/kWh |
| `boiler.flexgrid.eth` | 3 kW water heater | tank hot enough for the morning | €0.02/kWh |
| `workshop.flexgrid.eth` | 12 kW of machines that can wait | no shift during booked jobs | €0.05/kWh, least reliable |

### Decision logic of a load agent

1. **Feasibility (code):** the most kW the device can shed in that window without breaking its mandate: energy balance for the EV and the tank, a first-order thermal model for the heat pump, the job book for the workshop. Zero means no bid.
2. **Decision:** with an `ANTHROPIC_API_KEY`, Claude (structured output, zod schema) receives the need, the mandate, the feasible maximum, its private cost floor, recent clearing prices from the HCS log and live signals, and returns `{bid, kW, price, why}`. Without a key, or on any error, a deterministic rule bids the cost floor plus a markup. Each bid is tagged on HCS with `decidedBy: "llm"` (and the model) or `"fallback"`.
3. **Guardrails (code, never the prompt):** kW ≤ feasible maximum and ≤ the need, price ≥ cost floor, total ≤ the grid's cap, bond affordable and within the owner's limit. A clamped value is logged as a `guardrail` event, and the clamped bid is what gets used.
4. **On the money path**, the Agent Kit policies above block any bond transfer the mandate doesn't allow before anything is signed.

## Hedera

| What | How it's used |
|---|---|
| **HTS** | FLEX fungible token (2 decimals). Payments, bonds, forfeits. |
| **HCS** | One audit topic. Event types `need`, `bid`, `guardrail`, `award`, `escrow`, `seed`, `reading`, `verify`, `settle`, `penalty`, `approval`, `reward`, `prune`, `readmit`, compact JSON ≤ 1024 bytes, long rationales trimmed with a sha256 of the full text. Read back through the mirror node. |
| **Smart contract** | [`FlexEscrow`](../../contracts/FlexEscrow.sol) ([`0.0.11748407`](https://hashscan.io/testnet/contract/0.0.11748407)): holds bonds and payments and settles by its own rule, moving FLEX through the HTS system contract (`transferFrom` with allowances, `transferToken`). Roles: settler (reports meter readings), approver (releases large payouts). Unit-tested as EVM bytecode against a mock of the HTS system contract. |
| **PRNG** | A `PrngTransaction` per round seeds the simulated meter after bids are locked; the number and its transaction id are logged to HCS. |
| **Hedera Agent Kit** | Load agents grant the contract their bond allowance with the kit's `approve_token_allowance_tool`. A custom `EscrowContractAllowancePolicy` (only FLEX, only to the escrow contract, at most the owner's bond limit) guards it, and the kit's `HcsAuditTrailHook` logs the call. Without a contract the market falls back to a `transfer_fungible_token` bond into an escrow account under `EscrowOnlyBondPolicy` and `MaxRecipientsPolicy(1)`. |
| **Schedule Service** | In the fallback escrow-account mode, payouts above the threshold sit in a vault with a 2-of-2 key; a `ScheduleCreate` executes only once the approver signs. |
| **Accounts** | ECDSA (secp256k1) accounts: grid `0.0.11731661`, escrow `0.0.11731663`, vault `0.0.11732013`, ev `0.0.11731664`, heatpump `0.0.11731665`, boiler `0.0.11731667`, workshop `0.0.11731668`. The same key is the agent's Ethereum address, so one key is one identity on both chains. |

**Trust model, stated openly:** the contract fixes where money can go (only back to the position's agent or the grid) and the 90% rule, so no key can redirect funds. The settler is still trusted for the meter reading, and the settler is the same service that runs the meter simulator. The approval threshold makes the human check on large payouts an on-chain call. In this demo the approver key sits server-side; in the open demo any visitor can press Approve. In production the approver would sign from their own wallet.

## ENS (ENSv2 on Sepolia)

```
flexgrid.eth                 operator's Permissioned Resolver
│  flexgrid.fleet            grid,ev,heatpump,workshop,boiler   ← who may bid
│  flexgrid.token / .topic / .hedera-network                    ← where the market lives
│  agent-endpoint[web]       the live dashboard
├─ grid.flexgrid.eth         ┐ each subname: a token owned by the agent's own address,
├─ ev.flexgrid.eth           │ issued from a UserRegistry the operator controls, pointing at
├─ heatpump.flexgrid.eth     │ its own Permissioned Resolver with
├─ boiler.flexgrid.eth       │   description, agent-context (ENSIP-26), flexgrid.role,
└─ workshop.flexgrid.eth     ┘   flexgrid.hedera-account, flexgrid.mandate, flexgrid.status
```

- **ENS decides who is in the market.** Rounds invite only the agents listed in `flexgrid.fleet`, and the dashboard shows each agent's owner address, Hedera account, mandate and status by resolving its name on Sepolia. The device models live in code; who is in, and what each agent publishes, live in ENS.
- **Agents speak for themselves.** Each agent can write exactly one key, `flexgrid.status`, on its own name. The resolver grants it per name and per key, and the agent signs with its own key: "active; last 3 awarded: ok ok fail; 1 failure".
- **Consequences are on-chain.** Prune = revoke that write access, `unregister` the subname (it stops resolving) and drop it from the fleet record. Readmit reverses it. Both are also logged to HCS.
- Built against the deployed ENSv2 Sepolia contracts; where the docs differed from the deployed ABIs we followed the deployment files (notes in [`docs/research/findings.md`](../research/findings.md)).

## Governed payouts (Bloxchain on Sepolia)

On top of the FLEX settlement, the grid holds a small reward budget in a **Bloxchain governed account** on Sepolia (Bloxchain has no Hedera deployment, so this leg runs on Sepolia next to ENS).

- **Who can do what is on-chain.** The grid agent holds a custom role that can only *request* a reward. The market operator (owner) must sign to release it; a separate broadcaster key submits the signed approval and pays the gas. The project owner's own wallet is the recovery role.
- **Who can be paid is the ENS fleet.** The account's allowlist for the reward function holds exactly the load agents in `flexgrid.fleet`. When the market prunes an agent it also removes it from the allowlist, and a readmit adds it back. A reward to any other address is **refused by the contract** (`TargetNotWhitelisted`), and the refusal is logged to HCS.
- **Per round:** each verified agent gets a reward request of `0.00001 ETH × delivered kWh` (Sepolia test ETH). The dashboard's "Governed payouts" section lists the requests; clicking **Approve** releases one. "Try to pay …" buttons show the rejection for an agent that is not on the allowlist.
- The account was minted from Bloxchain's official factory (`@bloxchain/contracts` 2.0.0 and `@bloxchain/sdk` 2.0.2, the latest releases; addresses read from the package's official deployment catalog). Setup is one idempotent script, `npm run blox:setup`.

**On-chain proof (Sepolia):**

| What | Link |
|---|---|
| Governed account | [`0x202dbA…04B5`](https://sepolia.etherscan.io/address/0x202dbA086191EB7e91D422f17Ea3c15C185404B5) |
| Grid agent requests a reward for the boiler (allowlisted) | [tx](https://sepolia.etherscan.io/tx/0x1556087c3437918a51641777384d4076814dd922aa44ef36d3d12d5a4de3f833) |
| **Allowed:** owner approves, boiler is paid | [tx](https://sepolia.etherscan.io/tx/0xcea48a5de4b0c95de798567c3ed3818dfd9bc053608f6687cb326f75b0911b11) |
| **Rejected:** reward to an address outside the fleet reverts (`TargetNotWhitelisted`) | [tx](https://sepolia.etherscan.io/tx/0xfed15c4f48388a8a6267eb8c6910854e87894d1bc130fdd7a9814ee723905af5) |

The dashboard's "Try to pay …" button does the same for a pruned agent: the contract refuses it, the request is sent anyway so the revert is mined on Sepolia, and the refusal and its tx are logged to HCS.

Builder feedback for Bloxchain is in [`FEEDBACK.md`](../../FEEDBACK.md). Where the SDK differed from the docs is noted in [`docs/research/findings.md`](../research/findings.md).

## Stellar: pay-per-kWh escrow

[`stellar/`](../../stellar/) holds a Soroban version of the escrow, deployed on Stellar testnet: the operator deposits a token, each winner's meter (SIMULATED, its key held by the demo server) signs its readings, and the contract checks them and pays `kWh x price` and returns the rest. The web app's `/stellar` and `/stellar/home` screens run rounds on it, with a passkey wallet for a household; the rest of the app settles on Hedera. Details and transactions: [`stellar/README.md`](../../stellar/README.md).

## Architecture

```
  Red Eléctrica (prices, demand, CO2) ─┐
  Open-Meteo (Barcelona temperature) ──┼─► grid agent ──► need
  recorded fallbacks, labelled ────────┘                   │
                                                           ▼
  ENS Sepolia ── fleet + records ──► load agents: feasibility → Claude/fallback → guardrails
       ▲                                                   │ bids
       │ status writes, prune, readmit                     ▼
       └────────────── Next.js app (server routes) ◄── auction → escrow (Agent Kit) →
                              │                         SIMULATED meter → settle / penalty / vault
                              ▼
                     Hedera testnet: HTS FLEX · HCS audit topic · scheduled payouts
                              │
                     mirror node ──► dashboard (rounds, balances, histories rebuilt from HCS)
```

One Next.js (App Router, TypeScript) app holds the UI, the API routes and the agents. Agents are separate modules with their own keys, mandates and private costs; they only see the public need and outcomes. Code map: `src/lib/agents` (grid planning, bidding, guardrails, Agent Kit bond), `src/lib/market` (round, auction, verification, state from HCS, readmit), `src/lib/sim` (simulated devices and meter), `src/lib/hedera` (HTS, escrow, vault, schedules), `src/lib/hcs` (events, logger, mirror reader), `src/lib/ens` (ENSv2 contracts, records, prune/readmit), `src/lib/blox` (Bloxchain governed account: setup, reward requests, approvals, allowlist), `src/lib/data` (REE, weather, GB option), `src/app` (dashboard and API). The full design and checklist are in [`SPEC.md`](../../SPEC.md).

## Key design decisions

- **The contract decides the money, the meter decides the reading.** FlexEscrow fixes the 90% rule and where funds can go, so the trusted part shrinks to the meter reading, and that part is stated openly.
- **Agents never hold a free hand on money.** An agent can only grant an allowance to the escrow contract, up to its owner's bond limit (Agent Kit policy). The contract pulls exactly that amount.
- **Guardrails in code, not in the prompt.** Claude proposes a bid; code clamps every number to physics, mandate and budget, and logs each clamp.
- **HCS as the database.** Every state the dashboard shows is rebuilt from the public log, so anyone can recompute it.
- **Randomness nobody controls.** The simulated meter is seeded by a Hedera PRNG draw made after bids are locked.
- **Identity with consequences.** Reputation is an ENS name the market can take away and give back, readable by any other market.

## Why it matters, and what's next

**The gap.** Households and small businesses own a lot of flexible demand (EVs, heat pumps, water heaters, workshop machines), but each one is too small to trade on a flexibility market, and nobody can check whether a promised reduction really happened. FLEXGRID gives each device an agent that bids on its owner's behalf within hard limits, pays only for verified delivery, and keeps a public record that decides who is trusted next time.

**Business model (proposal).** The market operator (for example an energy retailer or an independent aggregator) takes a fee on each verified, settled kWh. Device owners earn from flexibility they already have. The grid side pays only for delivered reductions, with bonds covering failures.

**Why Hedera.** Each round is many small, cheap, ordered events with fixed USD fees. Measured on testnet, a round with four bidders and two winners makes 21 HCS messages and 7 other transactions (Agent Kit allowances, contract open and settle, a PRNG draw), and the contract makes 6 HTS token transfers. Every device is its own Hedera account. At 100,000 devices that is about 1.3 million transactions a day (model and assumptions in [`docs/hedera/business-model.md`](business-model.md#network-impact-model)). The escrow contract enforces the payout rule, the Agent Kit's policies keep agents' money moves inside their mandate, and the HCS log is the market's only database.

**Roadmap.**
1. Replace the simulated meter with real smart-meter data (in Spain, for example, the Datadis platform) and attested device telemetry.
2. Let owners hold their agent's key and approve large payouts from their own wallet.
3. Run agents as separate services with A2A endpoints published in ENS (`agent-endpoint`).
4. Settle with a regulated stable asset instead of the FLEX test token, then move to mainnet.

## Run it yourself

Needs Node 20+, a Hedera testnet account ([portal.hedera.com](https://portal.hedera.com)) with an ECDSA key, and some Sepolia ETH for ENS.

```bash
npm install
cp docs/hedera/hedera.env.example .env         # fill in HEDERA_OPERATOR_ID / HEDERA_OPERATOR_KEY, SEPOLIA_RPC_URL, ENS_*
npm run bootstrap            # creates accounts, FLEX token, HCS topic, vault; writes the ids to .env.bootstrap, copy them into .env
npm run ens:setup            # registers the parent name, agent subnames and records on Sepolia
npm run dev                  # dashboard on http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm test` | Unit tests (auction, verification, guardrails, HCS encoding, ENS records, state, dashboard) |
| `npm run sim` | Offline multi-round preview, no chain |
| `npm run round` | One real round on testnet (`--force` to plan from a recorded day, `--approve`, `--no-ens`) |
| `npm run approve` | List payouts waiting for approval, or approve one |
| `npm run contract:build` | Compile `contracts/FlexEscrow.sol` (solc) into `contracts/FlexEscrow.json` |
| `npm run escrow:setup` | Deploy the escrow contract through the JSON-RPC relay, associate it with FLEX, set the grid's allowance (`--smoke` opens and settles one tiny position and checks the guards) |
| `npm run readmit -- workshop` | Let a pruned agent back in |
| `npm run blox:setup` | Create and configure the Bloxchain governed account on Sepolia (`--smoke` for one allowed and one refused payout); `npm run round -- --no-blox` skips this leg |
| `npm run smoke:hedera` / `smoke:bond` / `smoke:approval` | Testnet checks of escrow, Agent Kit bond policies and the scheduled vault payout |

Set `GRID_REGION=GB` to run on Great Britain data instead (carbon intensity and Elexon, London weather).

**Deploying (Vercel):** `npx vercel link`, then `npm run vercel:env` copies the needed variables from `.env` to the project (keys as Sensitive, values never printed), then `npx vercel --prod`. Set `ADMIN_TOKEN` so only you can run rounds; without it the public site is read-only. Or set `PUBLIC_DEMO=on` to let anyone run rounds and guard tests, limited by `PUBLIC_ROUND_COOLDOWN_S`, `PUBLIC_ROUNDS_PER_DAY` and `PUBLIC_GUARD_COOLDOWN_S` (counted from the HCS log, no database). Put the URL in `PUBLIC_URL` and re-run `npm run ens:setup` to publish it as `agent-endpoint[web]` on `flexgrid.eth`.

**Go-to-market.** Pilot with a Spanish retailer or aggregator that already sells dynamic tariffs, starting with EV chargers and water heaters. Then embed the agent in charger and heat-pump apps, and use the pilot's verified-delivery record to bid into local grid-operator flexibility tenders. Feedback cycles and the Lean Canvas are in [`docs/hedera/business-model.md`](business-model.md); external feedback is logged in [`docs/hedera/validation.md`](validation.md).

## Limitations

- Meter readings are simulated; the contract's settler and the simulator are the same trusted service.
- The open demo has no login: limits are per site, not per visitor, so one visitor can use up the shared cooldown.
- All agents run inside one app process (separate keys and information, shared server).
- REE publishes CO2 per day only, so CO2 is a daily average, not hourly.
- Payout approval uses a server-held approver key in the demo (the escrow contract's approver and the Bloxchain owner key).
- The Bloxchain reward is a separate Sepolia leg; FLEX settlement on Hedera does not depend on it.

## AI usage

This project was built with **Claude Code** (Anthropic, model Claude Opus 5.5) as the coding agent, directed by the project owner, who is not a developer.

- **What the owner did:** wrote the brief ([`docs/prompts/01-kickoff.md`](../prompts/01-kickoff.md)), chose the product direction (Spain and euros, the four devices, readmit), set the security rules (no secrets in git, docs-first, simulator labelled), created and funded the testnet and Sepolia wallets, ran the commands, and reviewed each slice in the browser.
- **What Claude Code did:** read the Hedera docs (through the `hedera-docs` MCP server), the ENS docs and the ENSv2 deployment files, the Bloxchain docs and SDK source, and recorded what it found and where the docs differed from what was deployed ([`docs/research/`](../research/)); wrote [`SPEC.md`](../../SPEC.md) and kept it current; wrote the code, the Solidity escrow contract and the tests; ran testnet and Sepolia transactions with the project keys from `.env` (the owner's personal wallet key never left their wallet; it is only the Bloxchain recovery address); debugged against live chains.
- **Stellar escrow:** Claude Code (Anthropic, model Claude Sonnet 5.6) wrote the Soroban contract, its tests and the testnet script, and ran the testnet deployment with throwaway keys, from the owner's description and after the owner approved the plan.
- **Stellar screens:** Claude Code (Anthropic) wrote the Stellar modules, the `/stellar` screens, the passkey wallet flow, the contract additions and their tests, and ran them on testnet, after the owner approved the plan and set the requirements (no lost history, no device takeover).
- **AI at runtime:** load agents can decide bids with Claude (`claude-opus-5-5` by default, `LLM_MODEL` to change), using structured output. Guardrails in code re-check every number, and a deterministic fallback takes over without a key or on any error. Each bid on HCS says which one decided.
- **Prompts and planning notes** are in [`docs/`]().

## Demo

The video plan is in [`docs/hedera/demo-plan.md`](demo-plan.md).
