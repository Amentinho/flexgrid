# FLEXGRID — Spec

> This specification describes the earlier Hedera version. The Stellar version is described in [`stellar/README.md`](stellar/README.md).

A flexibility market for energy demand. A grid agent asks for a load reduction in a stressed or dirty time window. Flexible-load agents bid in a reverse auction to be paid for shifting. Winners lock a bond, deliver (as seen by a **simulated** meter), and get paid in an HTS token only if the reduction is verified. Agents that fail lose their bond. Agents that keep failing lose their ENS subname.

Status of each claim: ✅ verified in docs/npm, ⚠️ not yet verified (must be checked in the slice that uses it). Sources are in `docs/research/findings.md`.

---

## 1. Architecture

```
            live data (no keys)                       Ethereum Sepolia (ENSv2)
  REE REData (ES, default:  ─┐                 flexgrid.eth (parent, name TBD)
   spot €/MWh, demand, CO2)  │                  ├─ grid.flexgrid.eth
  Open-Meteo temperature ────┤
  GB option: Carbon Intensity│
   + Elexon BMRS ────────────┤
  recorded fixtures (fallback)┘                 ├─ ev.flexgrid.eth       each subname: own
                 │                              ├─ heatpump.flexgrid.eth PermissionedResolver,
                 ▼                              ├─ boiler.flexgrid.eth   agent key holds
  ┌───────────────────────────────────┐         └─ workshop.flexgrid.eth ROLE_SET_TEXT (EAC)
  │ Next.js app (TypeScript, Vercel)  │◄── discover fleet + read records (viem) ──┘
  │  /lib/market   auction, verify    │
  │  /lib/sim      seeded meter sim   │──── writes: register/unregister subname, records
  │  /lib/agents   LLM + guardrails   │
  │  /lib/hedera   HTS, HCS, escrow   │──── Hedera testnet ───────────────────────┐
  │  /app          fleet, auction,    │     FLEX token (HTS fungible)              │
  │                HCS log, prune UI  │     HCS topic "flexgrid-audit"             │
  │  /api/agents/[name]/{a2a,mcp}     │     accounts: grid, escrow, 4 load agents │
  └───────────────────────────────────┘◄── read back via mirror node REST ──────┘
```

- **One TypeScript app** (Next.js App Router) holds both UI and server routes. Agents run as server-side modules inside it, each with its own key and Hedera account. They are logically separate (own key, own mandate, own private cost; they only see the public need and the outcome) even though they share a process. Splitting them into separate services is out of scope.
- **Source of truth for the market history is the HCS topic.** The UI rebuilds auctions, bids, deliveries and penalties from mirror-node topic messages. No database. Agent identity and the fleet list come from ENS. Config that can't come from either (keys, topic id, token id) lives in env vars. Nothing in the UI is hard-coded.
- **Round driver:** a round is a sequence of short server calls (`post-need → collect-bids → award → deliver → verify-settle`), triggered from the UI (admin token required on the public deploy) so each fits inside a serverless function timeout. The public live link is read-only by default and shows the latest rounds from HCS.

Libraries: `@hiero-ledger/sdk` ✅, `@hashgraph/hedera-agent-kit` + `@hashgraph/hedera-agent-kit-ai-sdk` ✅, `ai` (Vercel AI SDK v7) ✅ + Anthropic provider, `viem` ✅, `zod`, `vitest`.

## 2. Agents and their rules

| Agent (ENS label) | Flex resource | Owner mandate (hard constraint) | Private cost model |
|---|---|---|---|
| `grid` | buyer | budget cap per round; payouts above `APPROVAL_THRESHOLD` need a human click | — |
| `ev` | 11 kW charger, car needs X kWh | car ≥ target kWh by deadline (e.g. 07:00) | low; rises as slack before deadline shrinks |
| `heatpump` | 5 kW heat pump | indoor temp stays in [min, max] °C | depends on outdoor temp (Open-Meteo) and preheat cost |
| `boiler` (water heater) | 3 kW element, tank | tank ≥ min °C at morning draw | very low, small capacity |
| `workshop` | 12 kW of deferrable machines | no shift during booked jobs | high (lost work); **lower physical reliability** in the sim |

**Grid agent decision:** reads the 48h carbon forecast, picks the highest-intensity window within the next N hours, sizes the need (kW) and a price cap, and posts it. The LLM writes the rationale and may adjust within bounds; guardrails clamp kW, window length and cap to configured limits.

**Load agent decision (per need):**
1. Deterministic **feasibility pre-check** computes the maximum kW the load can shed in that window without breaking its mandate (simple physics: energy balance for EV/tank, first-order thermal model for the heat pump using forecast outdoor temp). If 0 → no bid.
2. **LLM step** (structured output, zod schema) gets: the need, its mandate, feasibility max, private cost floor, recent market history from HCS (past clearing prices), and live signals. It decides whether to bid, how many kW, and the price, with a short rationale. It can weigh the cost of waiting (a later, cheaper window vs. the deadline) and strategic pricing above the floor.
3. **Guardrails** (code, not prompt) reject or clamp: `kW ≤ feasibleMax`, `price ≥ costFloor`, `price ≤ need.cap`, `bond affordable from own balance`, schema-valid. A guardrail hit is logged to HCS (`guardrail` event) and the clamped bid is used. If the LLM is unavailable, a deterministic heuristic bids `costFloor × markup`, and the bid is tagged `decidedBy: "fallback"`.
4. **Never break mandate** is enforced by step 1+3; the LLM cannot exceed the feasible max.

## 3. Market mechanics

**Reverse auction (pay-as-bid):** each agent submits at most one bid `{kW, priceTotal}` (all-or-nothing). Winner set = the subset of bids with `Σ kW ≥ need.kW` and minimum `Σ price`, subject to `Σ price ≤ need.cap`. With ≤5 agents this is an exact brute-force over subsets (2ⁿ). Ties: fewer winners, then lower agent id. If no subset covers the need, award the max-kW subset within the cap and mark the need `partially-filled`.

**Delivery and verification (simulated meter):**
- **Grid state is real, Spain by default (`GRID_REGION=ES`):** the grid agent reads Red Eléctrica's public REData API (no key): the day-ahead spot price for peninsular Spain at 15-minute resolution (today, and tomorrow once published), real and forecast demand, and CO2 intensity. REE publishes emissions and generation per day only (the hourly resolution is refused for those widgets), so CO2 is the latest daily average (tCO2 ÷ MWh). The grid agent targets the most expensive hour in the next 24 h. Need size comes from how far that hour sits above the 24 h average price (≥1.1× → 12 kW, ≥1.25× → 20 kW, ≥1.5× → 25 kW), times window demand vs the forecast average (×0.85–1.2). Willingness to pay in €/kWh is the price spread avoided plus the CO2 not emitted at €80/t, clamped 0.02–0.40, with at most €10 per round. **FLEX is a test token valued notionally at €1 (no real value)**, so device costs are in cents per kWh (EV 0.03, heat pump 0.06, water heater 0.02, workshop 0.05). Weather is Barcelona. Each feed falls back on its own to a date-free recording, labelled.
- **GB option (`GRID_REGION=GB`):** the grid agent reads live GB data from Elexon BMRS (system frequency, national demand outturn, day-ahead demand forecast, latest system imbalance price; free, no key) next to the carbon forecast. The dirtiest window is still chosen on carbon; the need grows with window demand vs the 24 h average (×0.85–1.2), willingness to pay grows with the imbalance price (×0.9–1.3), and low frequency (< 49.9 Hz) adds 10% for windows starting within 2 h. Each feed falls back on its own to a date-free recording, labelled.
- **Device delivery is SIMULATED, minute by minute** (`src/lib/sim/devices.ts`), seeded from `SIM_SEED` + round + device: EV owner may need the car early (likelier when charging is tight); heat-pump room cools toward the real outdoor temperature until thermostat/occupant override; water-heater tank cools and a shower (likelier 06–09 and 17–22 UTC, i.e. 07–10 and 18–23 in Barcelona in winter) can force a reheat; workshop rush jobs arrive at 45%/h. Shedding stops at the first override. Measured over 2000 rounds for a 1 h evening window: EV ≈ 98%, heat pump ≈ 97–98%, water heater ≈ 84%, workshop ≈ 58% verified. The cause is written into the `reading` event.
- Each winner posts `before` (baseline kWh) and `after` (metered kWh) readings to HCS, labelled `"source":"simulated-meter"`.
- **Verified** if `(before − after) ≥ 0.9 × committed kWh`. Otherwise **failed**.
- Outcome: verified → escrow pays bid price + returns bond. Failed → escrow refunds price to grid, bond is forfeited to grid (the penalty).
- **Prune rule:** an agent with 2 failures in its last 3 awarded rounds is retired: its record-write role is revoked, its subname is unregistered and removed from the fleet list, and a `prune` event goes to HCS.

## 4. Token and settlement design (proposal)

**FLEX — HTS fungible token** on testnet (2 decimals, symbol `FLEX`, treasury = grid account, no admin/supply key after creation beyond what bootstrap needs). Why a token and not HBAR: the payment and the bond are a clearly separate asset from gas, balances are easy to read on HashScan, and it is the natural "priced bid settled in HTS".

**Escrow pattern (simplest real payment-on-verified-delivery):**

| Step | Hedera action | Who signs |
|---|---|---|
| Award | `TransferTransaction`: grid → escrow, `price` FLEX (memo = round/bid id) | grid key |
| Award | `TransferTransaction`: load → escrow, `bond` FLEX (10% of price) — **the load agent's own DeFi action**, executed through the Agent Kit token tool | load agent key |
| Verified | escrow → load: `price + bond` | escrow key (settlement service) |
| Failed | escrow → grid: `price + bond` | escrow key |
| Large payout (> threshold) | `ScheduleCreateTransaction` wrapping the escrow → load transfer; it executes only once the human approver adds their signature (`ScheduleSign`) from the UI | escrow key at creation + approver key to execute |

The escrow account's key is held by the settlement service, the same trusted party that runs the meter simulator. That trust is stated openly in the README. Every transfer's transaction id is written into the matching HCS event, so HashScan and the HCS log cross-reference.

**Scheduled transactions (Hedera Schedule Service)** carry the human approval of large payouts, which makes the approval itself on-chain and verifiable. Design: a separate **payout vault** account whose key is a 2-of-2 threshold key [settlement key (= escrow key), approver key]. Rounds whose price + bond exceed `APPROVAL_THRESHOLD_FLEX` lock both payment and bond in the vault instead of escrow. On release (settle or penalty), the settlement service creates a `ScheduleCreate` for the transfer and signs it; the network keeps it pending until the approver's `ScheduleSign`, then executes it. The settlement key alone gets `INVALID_SIGNATURE` on the vault. Small rounds keep the plain escrow path. Verified on testnet with `npm run smoke:approval`. In the demo the approver key sits server-side behind the admin token; in production it would be the approver's own wallet.

**Agent Kit policies as guardrails on the money path:** each load agent posts its bond through the Agent Kit `transfer_fungible_token` tool. Custom `AbstractPolicy` subclasses block any transfer whose recipient isn't the escrow account or whose amount exceeds the mandate's max bond, alongside the built-in `MaxRecipientsPolicy(1)`. An Agent Kit hook mirrors each tool call into the HCS log. Verified: the transfer tool extends `BaseTransactionTool` (a `BaseTool`), so policies fire; a blocked call returns an ERROR result and nothing is signed.

**Agent → Hedera account:** each agent gets an **ECDSA (secp256k1)** Hedera account with `maxAutoAssociations = -1` (or an explicit `TokenAssociateTransaction`). The **same key** controls the agent's Sepolia address, so one key gives the agent an identity on both chains, and ENS records can point at it.

**Escrow smart contract (live, replaces the custodial escrow account when `ESCROW_CONTRACT_ID` is set).** [`contracts/FlexEscrow.sol`](contracts/FlexEscrow.sol), deployed on testnet as `0.0.11748407`:

| Step | Contract call | Who |
|---|---|---|
| Award | agent grants the contract a FLEX allowance of `bond` (Agent Kit `approve_token_allowance_tool`, `EscrowContractAllowancePolicy`); the grid holds a standing allowance | agent key / grid key |
| Award | `open(round, agent, price, bond)`: the contract pulls the bond from the agent and the payment from the grid (HTS `transferFrom`) | settler (escrow key) |
| Delivery | `settle(round, agent, committedWh, deliveredWh)`: ≥ 90% → agent gets price + bond; otherwise grid gets both. Above `approvalThreshold` the release waits | settler |
| Large payout | `approve(round, agent)` releases a waiting position | approver (operator key) |
| Broken round | `cancel(round, agent)`: bond back to the agent, payment back to the grid | settler |

Funds can only go back to the position's agent or the grid. HTS needs each account's main EVM address (its public-key alias when it has one, read from the mirror node); the long-zero form fails with `INVALID_ACCOUNT_ID`. Deployed through the JSON-RPC relay (`npm run escrow:setup`) because the SDK's `ContractCreateFlow` needs a fee cap the SDK cannot set. Unit-tested as EVM bytecode against a mock HTS (`tests/escrow-contract.test.ts`); smoke-tested on testnet.

**Meter randomness (Hedera PRNG).** After the winners' bonds are locked, the market submits a `PrngTransaction` and seeds the simulator with the number (`seed` event with the tx id). Visitor "owner events" (`ownerEvents`) cut a winner's shed short during the window; they are logged in the same event.

**Open demo.** `PUBLIC_DEMO=on` lets anyone call `POST /api/round` and the guard test. Limits are read from the HCS log (`src/lib/dashboard/public.ts`): a cooldown between rounds, a daily round cap and a guard-test cooldown; refused calls get 429 with `Retry-After`.

## 5. HCS audit trail

One topic, `flexgrid-audit`, with a submit key held by the app (only the market can write; anyone can read). Messages are compact JSON, **≤1024 bytes** ✅ (LLM rationales are trimmed to fit; the full text's sha256 is included).

```json
{"v":1,"t":"bid","round":"r-0007","agent":"ev.flexgrid.eth","kW":8,"price":"12.40","floor":"9.10",
 "decidedBy":"llm","model":"claude-haiku-5-5","guardrail":null,"why":"slack 5h before deadline…","whyHash":"…"}
```

Event types: `need`, `bid`, `guardrail`, `award`, `escrow`, `seed` (PRNG draw and visitor events), `reading`, `verify`, `settle`, `penalty`, `approval`, `prune`, `readmit`, `reward` (Bloxchain payout on Sepolia: requested, approved or rejected).

## 6. ENS layout (Sepolia, ENSv2) — live

Set up by `npm run ens:setup` (idempotent), used by every round. Contract calls follow the deployment files in `ensdomains/contracts-v2` (what is on chain), which differ from the docs in places; see `docs/research/findings.md`.

**Parent:** `flexgrid.eth`, registered through the ETHRegistrar (commit, wait 60 s, register; paid in Sepolia MockUSDC, which anyone can mint) with its subregistry and resolver set at registration ✅.

**Fleet as a subtree:** a `UserRegistry` (Verifiable Factory proxy) is the parent's subregistry. Each agent is a subname token **owned by the agent's own address** (its Hedera ECDSA key doubles as its Ethereum key), issued with no token roles, so the operator keeps the root roles that allow pruning ✅. **Discovery:** the parent's `flexgrid.fleet` record lists the labels; rounds invite only those agents, so adding or pruning changes the market with no code change ✅.

**Per-agent resolver:** each subname has its own Permissioned Resolver, seeded with its records in the deploy transaction. Records:

| Key | Standard | Value |
|---|---|---|
| `agent-context` | ENSIP-26 | Markdown: who the agent is, its mandate, how it is paid, that delivery is SIMULATED |
| `description` | ENSIP-5 | device and owner |
| `addr` (60) | ENSIP-9 | agent's Ethereum address |
| `flexgrid.role` | app | `grid` / `load` |
| `flexgrid.hedera-account` | app | native Hedera id, e.g. `0.0.11731664` |
| `flexgrid.mandate` | app | the owner's hard limits in one line |
| `flexgrid.status` | app | **written by the agent itself** after each awarded round, e.g. `active; last 3 awarded: ok ok fail; 1 failure` |
| parent: `flexgrid.fleet`, `flexgrid.token`, `flexgrid.topic`, `flexgrid.hedera-network` | app | discovery and Hedera pointers |
| `agent-endpoint[web]` | ENSIP-26 | public live link, written once deployed (`PUBLIC_URL`) |

**Access control:** the operator grants each agent `authorizeTextRoles(name, "flexgrid.status", agent)` on its own resolver. Verified on chain: an agent can write its own status, but not its own description and not another agent's status. Agents get 0.003 Sepolia ETH each for these writes.

**Prune** (2 failures in the last 3 awarded rounds): the operator revokes the agent's status-write role, `unregister`s the subname (it stops resolving) and removes the label from `flexgrid.fleet`; a `prune` event goes to HCS. A re-run of `ens:setup` does not re-issue pruned names unless `--readmit` is passed. Verified live: the workshop agent was pruned after two failed deliveries.

**Readmit** (operator decision: `npm run readmit -- <agent>`, `POST /api/readmit`, or the Readmit button on a pruned agent's card): the operator gives back the agent's status-write role, re-`register`s the subname to the agent's own address with its existing resolver (its records survived the prune) and adds it back to `flexgrid.fleet`; its status reads "active; readmitted, history reset". A `readmit` event goes to HCS; rebuilding state from the log removes the agent from the pruned set and starts its failure history afresh, while the earlier rounds stay on the log. Verified live: workshop and boiler readmitted.

**Reading:** through viem's canonical Universal Resolver first. On Sepolia that canonical proxy does not yet find ENSv2 names (checked on chain), so reads fall back to the ENSv2 `UniversalResolverV2` from the deployment files; once the canonical proxy serves them, the fallback stops being used.

**Not done:** ENSIP-25 / ERC-8004 registration (needs an ERC-8004 registry entry); ENSIP-28 account proofs and ENSIP-31 payment preference (encodings for Hedera chain 296 unverified); A2A/MCP `agent-endpoint` records wait for the deployed app.

## 7. Data flow (one round)

1. Grid agent fetches carbon forecast (live, fallback fixture) → posts `need` to HCS.
2. App resolves the fleet from ENS, calls each load agent with the need → feasibility → LLM → guardrails → `bid` (+ `guardrail`) to HCS.
3. Auction clears → `award` to HCS → grid and winners lock FLEX in escrow → `escrow` events with tx ids.
4. Simulator produces readings → `reading` events.
5. Verify → `settle` (pay) or `penalty` (forfeit) with tx ids; payouts above threshold wait for `approval`.
6. Failure counter check → maybe `prune`: unregister subname, revoke role, update `agent-fleet`, HCS event.
7. UI re-reads HCS + ENS and shows the round, balances and links to HashScan / Sepolia Etherscan / ENS app.

## 8. Demo plan (≈3½ min)

Scene by scene, with preparation and fallbacks: [`docs/demo-plan.md`](docs/hedera/demo-plan.md). Arc: live Spanish prices → ENS fleet and self-written records → a round run from the dashboard (bids, guardrails, Agent Kit bonds) → SIMULATED delivery, pay or forfeit → second failure prunes the workshop's ENS name → HashScan proof → vault approval / readmit.

## 9. Risks and open questions

| Risk | Impact | Mitigation |
|---|---|---|
| `hedera-docs` MCP not connected in this session | Hedera facts came from web docs, not the MCP | Connect it before slice (a), re-check SDK calls |
| ENSv2 Sepolia registration flow (MockUSDC payment, UserRegistry, VerifiableFactory) unverified ⚠️ | Could block slice (d) | Use `ens-cli` (emits calldata) to discover the exact calls; fallback: resolver-only subnames on a single PermissionedResolver (no per-agent isolation) |
| ENSIP-24/28/31 encodings (ERC-7930, chain 296) unverified ⚠️ | Records may not be read by other tools | Keep the plain vendor keys too, so the demo works regardless |
| ens-cli is experimental, not on npm | Install/behaviour may change | Use viem directly once calls are known |
| Mirror node lag (seconds) | UI shows events late | Optimistic UI from the server response, reconciled from mirror node |
| HCS 1024-byte limit | Long rationales fail | Trim + hash |
| LLM latency / outage | Slow or failed rounds | Timeout + deterministic fallback, tagged in HCS |
| Live APIs down | No live signal | Recorded fixtures in repo, labelled "recorded" in the UI |
| Public live link spends testnet funds | Anyone could drain the faucet balance | `ADMIN_TOKEN`, or the open demo's rate limits counted from HCS (cooldown, daily cap) |
| Deployment needs the owner's Vercel account | Can't publish the link myself | Owner runs `vercel deploy` or connects the GitHub repo |
| Escrow settler is trusted for the meter reading | Weaker trust story | FlexEscrow fixes where funds can go and the 90% rule; the reading itself stays trusted (simulated meter), stated in README |
| Bloxchain on Hedera | Not listed; ~16.16M gas mint and no official factory there | Phase 2 on Sepolia only (see §10) |

## 10. Phase 2 — Bloxchain governed payouts (Sepolia) — live

Bloxchain has no deployment on Hedera, so the governed account lives on **Sepolia**, as a parallel reward leg next to the Hedera FLEX settlement (which is unchanged).

- **Account:** a BasicAccount minted from the official BasicFactory (addresses from `@bloxchain/contracts/official-deployed-addresses.json`), env `BLOX_ACCOUNT`. Roles: owner = market operator key, broadcaster = escrow key's EVM address (pays gas for meta-transactions), recovery = the project owner's own wallet (`BLOX_RECOVERY`), and a custom role `FLEXGRID_PAYOUT_AGENT` held by the grid agent. Time lock 1 day.
- **Reward action:** a registered function `flexgridReward(bytes32)` (operation `FLEXGRID_REWARD`). A payout is `executeWithTimeLock(target = agent address, value = wei, selector, memo = round id)`. BasicAccount disables attached payments, so the ETH travels as the call's value to the agent address.
- **Allowlist = the ENS fleet.** The target whitelist for the reward selector holds exactly the load agents in `flexgrid.fleet`. A prune removes the agent from it in the same round; a readmit adds it back. A payout to any other address reverts on-chain with `TargetNotWhitelisted` (the "rejected" path).
- **Flow per round:** after verification, the grid agent requests a reward of `BLOX_REWARD_ETH_PER_KWH × delivered kWh` (default 0.00001) for each verified agent → HCS `reward` event `requested` → a human approves on the dashboard (owner signs an EIP-712 meta-approve, broadcaster submits) → `approved` with the Sepolia tx. Rejections are logged as `rejected` with the contract error.
- **Human approval vs time lock:** the 1-day time lock is the fallback release path; the owner's meta-approve releases immediately, which is what the demo uses.
- **Setup:** `npm run blox:setup` (idempotent: fund broadcaster and grid agent, mint, register the function, configure roles, sync the allowlist, fund the budget; `--smoke` pays one allowed reward and tries one rejected one). `BLOX_DISABLED=1` or `npm run round -- --no-blox` turns the leg off.
- **Dashboard:** "Governed payouts" section: allowlist, budget, roles, rewards waiting for approval (Approve button), recent decisions, and "Try to pay X" guard tests for agents that are not on the allowlist (e.g. after a prune).

Docs vs SDK differences found while building it are in `docs/research/findings.md`.

## 11. Task checklist

**(a) Hedera foundation**
- [x] Connect/verify `hedera-docs` MCP (connected; account creation checked against it; HashScan URL `hashscan.io/testnet/topic/<id>` confirmed)
- [x] Project scaffold (Next.js + TS + vitest), `npm test` green
- [x] Bootstrap script: create grid/escrow/agent ECDSA accounts, FLEX token, audit topic, write ids to `.env` (run on testnet: token `0.0.11731669`, topic `0.0.11731671`)
- [x] HCS logger (schema, ≤1024 B, trim+hash) + mirror-node reader
- [x] Escrow transfers (lock / release / forfeit) with tx ids (unit-tested and run on testnet via `npm run smoke:hedera`: settle + penalty, escrow back to 0, supply conserved)
**(b) Simulator and auction**
- [x] Seeded simulator (baseline/actual, reliability) — tests
- [x] Reverse auction (exact subset, cap, ties, partial fill) — tests
- [x] Verification + penalty + prune counter — tests
- [x] Round resolver (sim → verify → escrow plan → prune → HCS events) + offline preview `npm run sim`
**(c) Agents**
- [x] Live data clients (carbon fw48h, Open-Meteo) + fixtures fallback
- [x] Feasibility models per load (mandate never broken) — tests
- [x] LLM decision (Anthropic SDK, Claude Opus 5.5 structured output, low effort) + guardrails + fallback — tests for guardrails
- [x] Load agent bond deposit through Agent Kit token tool, guarded by custom policies (escrow-only recipient, max bond) + HCS hook — verified on testnet (`npm run smoke:bond`)
- [x] Grid agent need planning (`planNeed`) + human approval of large payouts via scheduled transaction from a 2-of-2 vault (`ScheduleCreate` / `ScheduleSign`) — verified on testnet
- [x] End-to-end testnet round: grid need → agent bids → auction → locks → simulated meter → settle/penalty/approval, all logged (`npm run round`, `npm run approve`); market state (histories, prunes, clearing prices, pending approvals) rebuilt from HCS
**(d) ENS**
- [x] Register parent on ENSv2 Sepolia; UserRegistry subtree; 5 subnames (`npm run ens:setup`)
- [x] Per-agent PermissionedResolver + records (ENSIP-26 agent-context); agents write their own status with a key- and name-scoped grant
- [ ] ENSIP-28 signed account proof, ENSIP-31 payment preference (encodings for chain 296 unverified; skipped for now)
- [x] Prune = revoke + unregister + fleet list update, live in rounds; rounds invite the ENS fleet
- [x] Readmit = re-grant + re-register + fleet list update + `readmit` HCS event (script, admin API, dashboard button)
**(e) UI**
- [x] Dashboard (`/`): live Spain price chart with the grid agent's planned window; fleet from ENS (each agent's own status record, mandate, Hedera account, balance, delivery dots, pruned state); rounds rebuilt from HCS (need, bids with guardrails and who decided, simulated-meter cause, verdict, settle/penalty links); totals; "Run a round" with live streamed log; Approve buttons for vault payouts; SIMULATED labels throughout
- [x] Read API `GET /api/state` (public, ids only, no keys); admin `POST /api/round` (streams progress) and `POST /api/approve`, token-protected on a public deploy, open on localhost in development
- [x] `GET /api/agents/<label>`: public JSON profile from ENS + HCS
- [ ] A2A agent cards: not served. A2A 1.0 cards must list a working A2A endpoint (`supportedInterfaces`), which the app does not implement; publishing a card would advertise one that doesn't exist
**(f) Ship**
- [x] Deploy (Vercel), read-only public mode, admin token for writes
- [x] README: setup, architecture, decision logic, AI usage, demo script, Hedera vs Sepolia split, business model, go-to-market, roadmap, network-impact estimate
- [ ] Validation: a few external testers on the live link; feedback recorded in `docs/hedera/validation.md` (form and log ready; no testers yet)
- [x] Run the Hedera `validate-submission` skill and fix the top gaps (`docs/hedera/hedera-scorecard.md`: business model and Lean Canvas, network-impact model, design decisions, GTM, CI, feedback form)
**(g) Phase 2 (optional): Bloxchain governed payout on Sepolia**
- [x] Governed account minted from the official factory; reward function, roles and allowlist configured (`npm run blox:setup`, smoke: allowed payout paid, non-allowlisted payout reverted)
- [x] Rounds request a reward per verified agent; prune/readmit keep the allowlist equal to the ENS fleet; `reward` HCS events
- [x] Dashboard: governed payouts section, Approve button, guard test; admin APIs `POST /api/reward/approve`, `POST /api/reward/test`
**(h) Live demo for judges**
- [x] Open demo mode with rate limits from the HCS log (`PUBLIC_DEMO`)
- [x] Live transactions panel with HashScan / Etherscan links while a round runs
- [x] Meter randomness from a Hedera PRNG transaction; visitor-triggered owner events
- [x] FlexEscrow smart contract: written, unit-tested in an EVM with a mock HTS, deployed (`0.0.11748407`), smoke-tested, used by rounds (settle and penalty verified on testnet); approval of large releases through the contract

## 12. Stellar escrow (Soroban, testnet)

A separate, pay-per-kWh escrow in [`stellar/`](stellar/), used by the `/stellar` screens; the Hedera settlement is unchanged. The operator deposits EURC or a test token per round and records winners (price per kWh, committed Wh); a verifier submits readings signed by each device's meter key (SIMULATED meters; the demo server holds the keys); the contract checks the signatures and pays `price x min(saved, committed)` and returns the rest. No bond and no 90% threshold. Refund to the operator after the deadline if nothing was settled; failed payments stay claimable. Meter figures are SIMULATED.

- [x] Contract and unit tests (`cargo test` in `stellar/`)
- [x] Deployed on testnet; one round run with a test token
- [ ] A round in Circle's testnet EURC (needs a faucet request)
- [x] `/stellar`: agents and auction record winners, the verifier settles
- [x] `/stellar/home`: passkey smart account, one demo device per wallet (write-once link), payout history from contract storage
- [x] `/stellar/replay`: a real Spanish peak day from Red Eléctrica (real grid data, simulated meters)
