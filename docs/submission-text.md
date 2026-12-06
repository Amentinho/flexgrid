# Submission text (draft to paste into ETHGlobal)

Edit freely; keep it in your own words. Fill in the video link once it's uploaded.

---

## Short description (one line)

AI agents sell household energy flexibility to the grid; a Hedera smart contract pays them only when delivery is verified, and agents that keep failing lose their ENS name.

## Description

When electricity is most expensive and dirtiest, some use can wait: an EV can pause charging, a water heater can coast. The EU needs 50% more flexibility by 2030, yet more than 70% of EU households have no dynamic-price contract, so that flexibility never reaches the grid (ACER).

FLEXGRID is a market run by AI agents:

- A **grid agent** reads live Spanish grid prices, demand and CO2 (Red Eléctrica) and posts a need for the priciest hour.
- **Load agents** for an EV, a heat pump, a water heater and a workshop decide whether and how to bid:
  - physics sets what each device can safely shed;
  - **Claude** decides the bid and explains why;
  - code guardrails clamp every number.
- The cheapest set of bids wins a reverse auction.
- Each winner authorises the **FlexEscrow smart contract on Hedera** to take its bond, through the **Hedera Agent Kit**, under a policy that only allows that contract.
- The contract pulls the bond and the grid's payment. After the delivery window, it pays the agent if at least 90% was delivered, and forfeits the bond to the grid otherwise.
- The meter is **simulated** (clearly labelled), seeded by **Hedera's PRNG** after bids are locked. Visitors can trigger owner events ("the EV owner leaves early") to make a delivery fail.
- Every step is logged to **HCS**; the dashboard is rebuilt from that log, with no database.
- Each agent has an **ENS name** on Sepolia (ENSv2) that it updates itself. Two failures in three rounds and the market unregisters the name; the agent is no longer invited.
- Rewards for verified agents come from a **Bloxchain governed account**: the grid agent can only request, a human approves, and the allowlist mirrors the ENS fleet. A reward to anyone outside it is refused on-chain.

**Try it:** https://flexgrid-ashy.vercel.app is an open demo. Anyone can run a round (one every 3 minutes), tick owner events, watch each transaction appear with explorer links, approve payouts and try a refused payment.

## How it's made

- **Stack:** Next.js and TypeScript with `@hiero-ledger/sdk`, the Hedera Agent Kit (our own `EscrowContractAllowancePolicy` plus the kit's `HcsAuditTrailHook`), and a Solidity escrow contract.
- **The contract:** it moves FLEX (an HTS token) through the HTS system contract with allowances. It was unit-tested as EVM bytecode against a mock of the system contract, then deployed through the JSON-RPC relay.
- **Two Hedera details we hit:**
  - the SDK's fee-cap overflow (it can't set a cap above about 21 HBAR, so `ContractCreateFlow` couldn't deploy the contract);
  - HTS rejecting long-zero addresses for aliased accounts.

  Both are documented in the repo.
- **Agents' bids:** Claude with structured output, and a deterministic fallback.
- **ENS:** ENSv2 contracts on Sepolia, with a per-agent resolver and a name-scoped write grant.
- **Bloxchain:** SDK 2.0.2 on the official Sepolia deployment.
- **Tests and CI:** 150 tests, run on GitHub Actions.

## Links

- Live demo: https://flexgrid-ashy.vercel.app
- Repo: https://github.com/Amentinho/flexgrid
- Escrow contract (Hedera testnet): https://hashscan.io/testnet/contract/0.0.11748407
- HCS audit log: https://hashscan.io/testnet/topic/0.0.11731671
- FLEX token: https://hashscan.io/testnet/token/0.0.11731669
- ENS (ENSv2, Sepolia): live proof page per name, read from the contracts with Etherscan links https://flexgrid-ashy.vercel.app/ens/flexgrid.eth and https://flexgrid-ashy.vercel.app/ens/ev.flexgrid.eth · ENS operator's transactions https://sepolia.etherscan.io/address/0x810B35B8981Af88af470162D1E6D8b26F1ba0f85 (ENS's Sepolia web apps don't list names on the current ENSv2 contracts yet)
- Bloxchain governed account: https://sepolia.etherscan.io/address/0x202dbA086191EB7e91D422f17Ea3c15C185404B5
- Bloxchain allowed payout: https://sepolia.etherscan.io/tx/0xcea48a5de4b0c95de798567c3ed3818dfd9bc053608f6687cb326f75b0911b11
- Bloxchain refused payout: https://sepolia.etherscan.io/tx/0xfed15c4f48388a8a6267eb8c6910854e87894d1bc130fdd7a9814ee723905af5
- Video: (add link)

## Notes for judges

- The meter readings are simulated; prices, demand, CO2 and weather are live. FLEX is a test token.
- **Bloxchain:** the Builder Feedback Form has been completed; our feedback is in `FEEDBACK.md` at the repo root.
- AI usage: built with Claude Code; details in the README "AI usage" section.
