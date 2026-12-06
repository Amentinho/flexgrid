# Business model, go-to-market and network impact

## The opportunity, with sources

- The EU needs **50% more flexibility by 2030**, and **more than 70% of EU households lack dynamic pricing contracts**, so most household flexibility is never offered to the grid. ([ACER, *Unlocking flexibility: no-regret actions to remove barriers to demand response*](https://www.acer.europa.eu/monitoring/MMR/barriers-demand-response-2025))
- With supportive policies, about **15% of heat-pump electricity use could become price-responsive, cutting EU peak demand by about 3% by 2030**, and **up to half of EVs (19.6 million) could be enabled for smart charging**. ([Ember, *Batteries and demand flexibility are ready to scale across the EU*](https://ember-energy.org/latest-insights/batteries-and-demand-flexibility-are-ready-to-scale-across-the-eu/))

The flexibility exists in millions of small devices. What's missing is a cheap way to sell it in small amounts and to prove each reduction happened. FLEXGRID provides both: an agent per device, and pay-on-verified-delivery settlement with a public record.

## Lean Canvas

| Block | FLEXGRID |
|---|---|
| **Problem** | 1. Household and small-business flexibility is too small to trade one device at a time. 2. Nobody can check cheaply that a promised reduction happened. 3. Device owners won't hand control to a third party without hard limits. |
| **Customer segments** | Buyers: distribution system operators (DSOs) and balancing-responsible parties that need local peak relief. Sellers: owners of EVs, heat pumps, water heaters and flexible commercial loads. Early adopters: energy retailers and aggregators that already run dynamic tariffs. |
| **Unique value proposition** | Paid only for verified delivery, decided by a smart contract; each device bids through its own agent inside limits its owner sets; every step is on a public log anyone can audit. |
| **Solution** | Grid agent posts a need from live prices and demand; device agents bid (feasibility from physics, decision by Claude, guardrails in code); reverse auction; bonds and payments in the FlexEscrow contract; metered delivery settles or forfeits; repeat failures lose their ENS name. |
| **Channels** | Energy retailers and aggregators offer it to their customers as an opt-in "earn from flexibility" feature; device makers (EV chargers, heat pumps) embed the agent; DSO flexibility tenders. |
| **Revenue streams** | Operator fee per verified, settled kWh. Optional SaaS fee to retailers/aggregators for running the market for their customer base. |
| **Cost structure** | Hedera transaction fees (a fixed USD schedule, so cost per round is predictable); LLM calls per bid (falls back to rules when unavailable); meter-data integration; customer acquisition through partners. |
| **Key metrics** | Verified kWh shifted per month; share of awarded commitments delivered (≥ 90% rule); active devices; peak kW available per zone; payout per device owner. |
| **Unfair advantage** | A delivery and reputation record per device that is public and portable (HCS log + ENS name), so a reliable device is worth more on any market that reads it. |

## Why it needs a shared ledger

A single aggregator's database could run an auction. The ledger matters when several parties don't trust each other: the grid buyer, many device owners and the market operator. Each of them can check on their own that:

- the payment was locked before delivery;
- the 90% rule was applied as written;
- penalties went where the contract says.

The ENS identity and the HCS history let a device carry its reputation from one operator to another, instead of it being locked inside one company's database.

## Go-to-market

1. **Pilot with one retailer or aggregator in Spain** that already sells dynamic tariffs. Start with EV chargers and water heaters: their flexibility is easiest to model and verify.
2. **Real meter data.** Replace the simulated meter with smart-meter readings (in Spain, the Datadis platform exposes consumption data with the customer's consent) and, where available, device telemetry.
3. **Device partnerships.** Ship the agent inside EV-charger and heat-pump apps, so owners opt in with one tap and set their limits there.
4. **DSO tenders.** Use the pilot's verified-delivery record to bid into local flexibility tenders.
5. **Settlement asset.** Move from the FLEX test token to a regulated stable asset, then to mainnet.

## Market feedback cycles

| Cycle | Who | How | What it informs |
|---|---|---|---|
| Live demo testers | Developers, energy people, hackathon judges | The open demo plus the feedback form ([GitHub issue form](https://github.com/Amentinho/flexgrid/issues/new?template=feedback.yml)); results go in [`validation.md`](validation.md) | UX, clarity of the trust model, which device types matter |
| Device owners | EV and heat-pump owners | Short interviews: what limits they would set, what payout makes it worth it | Mandates, bond sizes, minimum payout |
| Buyers | Retailer / aggregator / DSO practitioners | Walk-through of a round and the audit log | Pricing, verification threshold, regulatory fit |
| In-market data | Pilot devices | Delivery rate, failures by cause, clearing prices from HCS | Auction design, bond levels, reliability scoring |

## Network impact model

Measured on testnet: a round with four bidders and two winners makes **21 HCS messages and 7 other Hedera transactions**:
- 2 Agent Kit allowances;
- 2 contract `open` calls;
- 1 PRNG draw;
- 2 contract `settle` calls.

The contract also makes 6 token transfers through the HTS system contract. In general:

**Hedera transactions per round ≈ 4 + B + 9·W**

- B = bids, W = winners.
- The fixed 4 are the need, the award, the PRNG draw and the seed record.
- Each winner adds about 9: allowance, open, settle, two escrow records, reading, verify, settlement record, Agent Kit audit message.

**Accounts.** Every device is its own Hedera account, plus one per grid buyer.

| Scale (illustrative assumptions) | Devices = accounts | Assumption | Transactions per day | Average TPS |
|---|---|---|---|---|
| Pilot | 1,000 | 96 rounds/day (15-minute market periods); each device bids 4×/day and wins once | ≈ 4,000 + 9,000 + 400 ≈ 13,400 | ≈ 0.16 |
| City | 100,000 | same | ≈ 1.3 M | ≈ 15 |
| Country-scale | 1,000,000 | same | ≈ 13 M | ≈ 150 |

These are estimates from the measured per-round footprint, not traction figures. Rounds cluster around peak hours, so peak TPS would be several times the average.
