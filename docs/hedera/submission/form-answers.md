# ETHGlobal form: answers to paste

One section per page of the form, in order. Edit freely.

---

## Project details

- **Category:** Artificial Intelligence
- **Emoji:** ⚡
- **Demo link:** https://flexgrid-ashy.vercel.app
- **Short description (max 100 characters):** AI agents sell household flexibility to the grid and get paid only for verified delivery.

### Description

When electricity is most expensive and dirtiest, some use can wait: an EV can pause charging, a water heater can coast. The EU needs 50% more flexibility by 2030, yet more than 70% of EU households have no dynamic-price contract, so that flexibility never reaches the grid (ACER).

FLEXGRID is a market run by AI agents. A grid agent reads live Spanish grid prices, demand and CO2 (Red Eléctrica) and posts a need for the priciest hour. Load agents for an EV, a heat pump, a water heater and a workshop decide whether and how to bid: physics sets what each device can safely shed, Claude decides the bid and explains why, and code guardrails clamp every number. The cheapest set of bids wins a reverse auction.

Each winner authorises the FlexEscrow smart contract on Hedera to take its bond. The contract pulls the bond and the grid's payment, then after the delivery window pays the agent if at least 90% was delivered, or forfeits the bond to the grid. The meter is simulated (clearly labelled) and seeded by Hedera's PRNG after the bids are locked. Visitors can trigger owner events ("the EV owner leaves early") to make a delivery fail. Every step is logged to HCS, and the dashboard is rebuilt from that log, with no database.

Each agent has an ENS name on Sepolia (ENSv2) and updates its own status record. Two failures in three rounds and the market unregisters the name, so the agent is no longer invited. Rewards come from a Bloxchain governed account: the grid agent can only request, a human approves, and the allowlist mirrors the ENS fleet. A payment to anyone outside it is refused on-chain.

It's an open demo: anyone can run a round (one every 3 minutes), tick owner events, watch each transaction appear with explorer links, approve payouts and try a refused payment.

### How it's made

Next.js and TypeScript, deployed on Vercel. On Hedera we use `@hiero-ledger/sdk` and the Hedera Agent Kit with our own EscrowContractAllowancePolicy (an agent may only grant a FLEX allowance to the escrow contract, and only up to its maximum bond) plus the kit's HcsAuditTrailHook, which writes every agent tool call to HCS. The FLEX token is an HTS token. The FlexEscrow contract is written in Solidity and moves FLEX through the HTS system contract (0x167) with allowances. We unit-tested it as EVM bytecode against a mock of the system contract, then deployed it through the JSON-RPC relay with viem. The simulated meter is seeded by Hedera's PRNG, and HCS is the only database.

Two Hedera details we hit and documented in the repo: the SDK cannot set a fee cap above about 21 HBAR, so ContractCreateFlow couldn't deploy the contract; and HTS rejects long-zero EVM addresses for accounts that have an ECDSA alias, so we resolve each account's main EVM address from the mirror node.

Load agents decide bids with Claude (structured output). Guardrails in code re-check every number, and a deterministic fallback takes over on any error. Each bid on HCS records which one decided.

ENS: the current ENSv2 contracts on Sepolia, with a per-agent resolver and a name-scoped write grant, so each agent can write only its own status record. ENS's Sepolia web apps don't list ENSv2 names yet, so each name has a live proof page (/ens/<name>) that reads the contracts directly.

Bloxchain: SDK 2.0.2 on the official Sepolia deployment, with a custom registered function, a request-only role for the grid agent, EIP-712 meta-approvals by the owner, and an allowlist synced with the ENS fleet.

150 tests, run on GitHub Actions.

### GitHub

Amentinho/flexgrid (already added, Primary, Monorepo).

---

## Images

| Slot | File |
|---|---|
| Logo (square) | `docs/hedera/submission/logo.png` (512×512) |
| Cover (16:9) | `docs/hedera/submission/cover.png` (1280×720) |
| Screenshot 1 | `screenshot-1-market.png`: live grid price, the grid agent's plan, Run a round with owner events, totals |
| Screenshot 2 | `screenshot-4-round-claude-bids.png`: one round with Claude's bids and reasons, the Hedera PRNG draw, the failed delivery and the forfeited bond |
| Screenshot 3 | `screenshot-2-fleet-ens.png`: the agents discovered from ENS, with their records and Hedera accounts |
| Screenshot 4 | `screenshot-3-bloxchain.png`: governed payouts waiting for approval, the allowlist and the "outside the fleet" test |
| Screenshot 5 | `screenshot-5-ens-proof.png`: flexgrid.eth read live from the ENSv2 contracts, with Etherscan links |

---

## Tech stack

- **Ethereum developer tools:** viem, solc (pick "Other" or type them if they are not in the list)
- **Blockchain networks:** Hedera (testnet), Ethereum Sepolia
- **Programming languages:** TypeScript, Solidity
- **Web frameworks:** Next.js, React
- **Databases:** None (Hedera Consensus Service is the log the dashboard is rebuilt from)
- **Design tools:** None
- **Other technologies** (type each, press Enter): Hedera Agent Kit, @hiero-ledger/sdk, Hedera Token Service, Hedera Consensus Service, Hedera PRNG, ENSv2, Bloxchain SDK, Claude API (Anthropic), Vercel, Vitest, GitHub Actions, Red Eléctrica API

### How AI tools were used

Built with Claude Code (Anthropic, Claude Opus 5.5) as the coding agent, directed by the project owner, who is not a developer. The owner wrote the brief, chose the product direction (Spain and euros, the four devices, readmit), set the rules (no secrets in git, docs first, the simulator labelled), created and funded the wallets, and reviewed each slice in the browser. Claude Code read the Hedera, ENS and Bloxchain docs (Hedera through its docs MCP server), wrote the spec, the code, the Solidity contract and the tests, ran the testnet and Sepolia transactions, and debugged against the live chains. At runtime, the load agents use Claude to decide their bids, with guardrails in code and a deterministic fallback. Prompts and notes are in docs/ in the repo.

---

## Track & prizes

The 1–10 ease ratings are your call; the numbers below are only suggestions based on what we hit.

### Hedera

**Why we're applicable:**
Hedera runs the money and the record: an HTS token (FLEX), a Solidity escrow that calls the HTS system contract to hold bonds and pay only verified delivery, the PRNG to seed the simulated meter, HCS as the only database, and the Hedera Agent Kit with our own allowance policy and its HCS audit hook.

**Link to code:**
https://github.com/Amentinho/flexgrid/blob/49e4e89b509aa7b53471e4219aad125b1fdc1d43/contracts/FlexEscrow.sol#L92-L114

**Ease (suggested):** 7

**Feedback:**
The docs MCP server made it easy to check the SDK before writing code. Two things cost us time. The JS SDK can't set a max transaction fee above about 21.47 HBAR (an int32 overflow), so ContractCreateFlow couldn't deploy a larger contract and we used the JSON-RPC relay instead. And HTS calls fail with INVALID_ACCOUNT_ID when given a long-zero address for an account that has an ECDSA alias; a note in the HTS system-contract docs saying to use the alias (evm_address from the mirror node) would save others the same debugging.

### ENS

**Why we're applicable:**
ENS is the agents' identity and reputation: each agent has a subname of flexgrid.eth on the ENSv2 contracts, writes only its own status record, and the market discovers the fleet from ENS. An agent that fails twice in three rounds loses its name, and that removal also takes it off the Bloxchain payout allowlist.

**Link to code:**
https://github.com/Amentinho/flexgrid/blob/49e4e89b509aa7b53471e4219aad125b1fdc1d43/src/lib/ens/chain.ts#L154-L174

**Ease (suggested):** 6

**Feedback:**
The ENSv2 contracts were clean to use once we read the deployment files in contracts-v2: per-name resolvers and authorizeTextRoles gave us exactly the "agent may write only its own status" permission we wanted. The gap: ENS's Sepolia app and explorer show our names as available or "doesn't exist" even though they resolve through UniversalResolverV2, so we built our own live proof page. A v2-aware explorer, or a note in the docs on how to verify v2 names, would help builders and judges.

### ParticleCS (Bloxchain)

**Why we're applicable:**
A Bloxchain governed account pays the agents' rewards: the grid agent holds a role that can only request a payout, a human approves with an EIP-712 meta-transaction, and the allowlist mirrors the ENS fleet. A payment outside the fleet is refused on-chain, and judges can trigger that refusal from the dashboard.

**Link to code:**
https://github.com/Amentinho/flexgrid/blob/49e4e89b509aa7b53471e4219aad125b1fdc1d43/src/lib/blox/governed.ts#L251-L293

**Ease (suggested):** 6

**Feedback:**
The model fits agents well (request vs approve, per-selector roles, target allowlist), and explainError and the official address catalog were great. Main friction: the docs describe SDK 1.x while npm ships 2.x; BasicAccount disables attached payments, which we only found by reverting; and a meta-transaction can succeed while its inner operation fails, which assertInnerSuccess catches but the docs don't highlight. Full notes are in FEEDBACK.md in the repo.

---

## Video

Upload the recording (2–4 minutes, at least 720p, voice, no music, not sped up).
