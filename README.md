# FLEXGRID — get paid for using less at peak time

At the most expensive hour of the day, some electricity use can wait: an EV can pause charging, a heat pump can coast, a
water heater can hold. FLEXGRID pays a household for exactly that, on **Stellar testnet**: the money is locked first,
the device's meter signs what it used, a Soroban contract checks the signature and pays `kWh saved × price`, and the
household gets a receipt anyone can re-check.

- **Try it:** `/stellar/demo` — one button, about a minute, no sign-up. Marta, a fictional household, earns euros for
  pausing her EV. The separate deployment at `https://flexgrid-stellar.vercel.app` is **not live yet**.
- **Contract:** [`CCYZP2WQPEAP757P3RYCK7A3VAQIO6HSB2DMBULMMSQ5D5SD7TYCQJ5Q`](https://lab.stellar.org/r/testnet/contract/CCYZP2WQPEAP757P3RYCK7A3VAQIO6HSB2DMBULMMSQ5D5SD7TYCQJ5Q)
  ([a settlement with a signed reading](https://stellar.expert/explorer/testnet/tx/c43de12711a86de7bb6a2e1e0e9f1802ccff16aaed4c9f53ebf09e20b970b6e0))

> **What is real and what is not.** The contract, the transactions, the signature checks and the passkey wallet are real,
> on testnet. Testnet EURC has no value. **The meters are SIMULATED, and the demo server holds their keys.** Grid prices
> are public Red Eléctrica data, live or a recorded day, and each screen says which.

## The problem

A home's flexible demand is too small to sell on its own, and a promise to use less is worth nothing unless someone can
check it and pay for it. ACER reports that [more than 70% of EU households have no dynamic-price
contract](https://www.acer.europa.eu/monitoring/MMR/barriers-demand-response-2025), so their flexibility never reaches
the grid.

Spain already buys demand response from large consumers: its grid operator
[reports assigning 2,068 MW](https://www.ree.es/es/nota-de-prensa/2026/11/subasta-srad-asigna-2068-mw-potencia-primer-semestre-2027)
of it for the first half of 2027. Offers there are reported to need
[at least 1 MW](https://atticaenergia.es/srad-respuesta-activa-demanda-empresas/), far beyond one home. Spain has also
[recently regulated the independent aggregator](https://strategicenergy.eu/spain-regulates-independent-aggregators-unlocking-new-power-flexibility-model/),
a party that can pool small consumers without being their electricity supplier.

## Who pays, and why

**The buyer is an aggregator or an electricity retailer.** It pays households for the energy they move out of an
expensive hour, because buying it later is cheaper, and it can offer pooled flexibility onwards. The household pays
nothing and keeps control: its device bids only within limits it set.

An illustration from the recorded day the demo uses: the peak hour costs €326 per MWh and the day's average is €246.
Moving 11 kWh from the peak to an average hour is worth about €0.88; the demo pays the household about €0.44 of it. This
is wholesale energy only, on one day. It leaves out network charges, taxes, costs and any payment for capacity, and it
is not a forecast.

**Where it stands:** a working testnet prototype. There are no users, customers or partners yet.

## How it works

```mermaid
sequenceDiagram
    participant O as Grid buyer (operator)
    participant C as FlexEscrow (Soroban)
    participant M as Device meter (SIMULATED)
    participant V as Verifier
    participant H as Household (passkey wallet)
    Note over O: Red Eléctrica prices pick the peak hour.<br/>Devices bid, the cheapest set wins.
    O->>C: open: deposit EURC and record the winners' prices and kWh
    M->>V: signed reading (contract, round, account, device, normal Wh, used Wh)
    V->>C: settle
    C->>C: check each meter signature
    C->>H: pay price × kWh saved
    C->>O: return the rest
    H->>C: receipt: figures and signature, kept in contract storage
```

- **Money first.** The deposit must cover every winner before anyone acts. If nobody settles by the deadline, the
  operator takes it back.
- **Meter-signed readings.** Each account's device has its own ed25519 key, registered once. The signature names the
  network, contract, round, account and device, so it cannot be replayed or moved. A changed figure fails the whole call.
- **The verifier cannot redirect money** or change a reading. It can only submit what the meters signed, once, in time.
- **Nothing depends on events.** Payout history and device links live in contract storage.
- **A receipt for every payout:** normal use, use during the event, kWh saved, price, amount, the signature checked in
  your browser, and the settlement transaction.
- **A wallet without a seed phrase.** A household signs up with a face or fingerprint (passkey smart account), and the
  server pays the fee.

**How "normal use" is calculated:** it is the simulator's model of what the device would have drawn during the window if
nothing had been asked of it: its usual power for that time, with a little noise. It is not a measured history. A real
deployment needs a baseline method agreed with the buyer, built from past meter data; that is not built.

## Why Stellar

- **Euros on chain.** EURC is a Stellar asset the contract can hold and pay out.
- **Signature checks and passkeys are built in.** The contract verifies the meter's ed25519 signature natively, and a
  household's passkey wallet is a contract account.
- **Small payments make sense.** On testnet, opening and settling a warm round cost about 0.004 XLM at low rent rates.
  Rent is nearly the whole cost, so the contract reuses a fixed set of entries. Rates move a lot on testnet; see the
  [measurements](stellar/README.md#fees).
- **Onboarding without XLM.** A sponsor pays a new household's wallet fee.

## Limits

- Meters are simulated and the demo server holds their keys, so a signature shows the mechanism, not an independent
  measurement. A real meter or charger would have to hold its own key.
- "Normal use" is modelled, not measured, and nothing yet stops a real participant from inflating a baseline.
- One server holds both the operator and the verifier keys: separate roles, not separate parties.
- An account keeps its last 3 receipts and the contract its last 12 rounds.
- A household plays a demo device; no real device is controlled.
- Testnet only. The passkey wallet software (Smart Account Kit) and this contract are unaudited.
- The open demo's limits are per site, not per visitor, and testnet may be [reset](stellar/README.md#if-testnet-is-reset).

## Code

| Where | What |
| --- | --- |
| [`stellar/contracts/flex-escrow`](stellar/contracts/flex-escrow/src/lib.rs) | The Soroban contract and its tests (bad, changed, borrowed and replayed signatures) |
| [`src/lib/stellar`](src/lib/stellar) | Rounds, the simulated meter's signatures, receipts, the demo's story, limits |
| [`src/app/stellar`](src/app/stellar), [`src/app/api/stellar`](src/app/api/stellar) | Screens and server routes |
| [`stellar/README.md`](stellar/README.md) | Contract calls, trust model, fees, funding the demo |

CI runs the contract's format check, lint and tests, and the app's type check, tests and build.

## Run it

```bash
npm install
cp .env.example .env
npm run stellar:setup     # creates and funds testnet keys, deploys the contract; send it EURC from faucet.circle.com
PRODUCT=stellar npm run dev
npm test                  # app tests
cd stellar && cargo test  # contract tests
```

## Earlier work (before 14 Dec)

Before 14 December 2026 (commits of 5 and 6 December) this repository held an energy flexibility market built on
**Hedera, ENS and Bloxchain**: the grid planning from Red Eléctrica data, the device models and meter simulator, the
bidding rules and reverse auction, and the first dashboard. It is described in [`docs/HEDERA.md`](docs/HEDERA.md) and
is not part of this entry's new work.

**New since then (from 21 December):** the Soroban contract and its tests, meter-signed readings, the Stellar round and
its screens, the passkey wallet, the real peak-day replay, the savings receipt, the judge demo, the `PRODUCT=stellar`
build and the contract CI. The Stellar version reuses the planning, device and auction code above.

## AI usage

Built with **Claude Code** (Anthropic) as the coding agent, directed by the project owner, who is not a developer.

- **The owner** chose the product and its direction, set the rules (testnet only, no secrets in git, simulated data
  labelled, nothing invented), approved each plan, funded test wallets and reviewed the results.
- **Claude Code** read the documentation, wrote the contract, the app code, the tests and these texts, ran testnet
  transactions with throwaway and project keys, and opened and merged the pull requests after CI passed.
- **At runtime** device agents can word their bids with Claude; code re-checks every number, and fixed rules take over
  without it. The judge demo uses the fixed rules only.

The AI usage of the earlier work is described in [`docs/HEDERA.md`](docs/HEDERA.md#ai-usage).
