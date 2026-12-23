# FLEXGRID — get paid for using less at peak time

At the most expensive hour of the day, some electricity use can wait: an EV can pause charging, a heat pump can coast, a
water heater can hold. FLEXGRID pays a household for exactly that, on **Stellar testnet**: the money is locked first,
the device's meter signs what it used, a Soroban contract checks the signature and pays `kWh saved × price`, and the
household gets a receipt anyone can re-check.

- **Try it:** [flexgrid-stellar.vercel.app/stellar/demo](https://flexgrid-stellar.vercel.app/stellar/demo) — one button,
  under a minute, no sign-up. Marta, a fictional household, earns euros for pausing her EV.
- **Contract:** [`CCAGTZEHDKBEUGOWTGTXGBOTJ3CF2GAP4NAYMK3UN6ALM7UFJA65DXVT`](https://lab.stellar.org/r/testnet/contract/CCAGTZEHDKBEUGOWTGTXGBOTJ3CF2GAP4NAYMK3UN6ALM7UFJA65DXVT)
  ([a settlement with a signed reading](https://stellar.expert/explorer/testnet/tx/5fe20abc94101d82fe15e1a2080b0d842f0d6fe196eb8ae0757ef9d246530ba7))

> **What is real and what is not.** The contract, the transactions, the signature checks and the passkey wallet are real,
> on testnet. Testnet EURC has no value. **The meters are SIMULATED, and the demo server holds their keys.** Grid prices
> are public Red Eléctrica data, live or a recorded day, and each screen says which.

## How to run

Needs Node 22.12 or newer. Nothing else, and no keys, to look around:

```bash
git clone --branch stellar https://github.com/Amentinho/flexgrid && cd flexgrid
```

```bash
npm run demo
```

`npm run demo` installs the dependencies if needed and starts the app at `http://localhost:3000`. **Without keys it is
read-only**: the market, the buyer view and the receipts show the deployed contract's real testnet data, and the
buttons that send transactions are disabled.

To run rounds yourself, make your own testnet copy (new keys funded by Friendbot, your own contract, a test token, so
no faucet is needed), then start the demo again:

```bash
cp .env.example .env && npm run stellar:setup -- --test-token
```

Tests: `npm test` and `npm run typecheck` for the app; `cargo test` in `stellar/` for the contract (needs Rust).

### Environment variables

All are optional. [`.env.example`](.env.example) lists them with a line each; `npm run stellar:setup` writes the first
two groups.

| Variable | What it is |
| --- | --- |
| `STELLAR_OPERATOR_KEY`, `STELLAR_VERIFIER_KEY`, `STELLAR_SPONSOR_KEY`, `STELLAR_METER_SECRET` | Secrets needed to run rounds and create wallets |
| `STELLAR_CONTRACT_ID`, `STELLAR_AGENT_EV`, `_HEATPUMP`, `_BOILER`, `_WORKSHOP` | Public ids; empty means the deployed demo's |
| `STELLAR_AGENT_..._KEY`, `STELLAR_ISSUER_KEY`, `STELLAR_TOKEN_ID`, `STELLAR_TOKEN_CODE` | Used by setup, top-up and the test token |
| `STELLAR_RPC_URL`, `STELLAR_MAX_ROUND`, `STELLAR_ROUND_COOLDOWN_S`, `STELLAR_ROUNDS_PER_DAY` | RPC endpoint and limits |
| `PUBLIC_DEMO`, `ADMIN_TOKEN` | Who may run rounds on a deployed copy |
| `ANTHROPIC_API_KEY`, `LLM_MODEL` | Optional Claude wording of bids; not used by the judge demo |
| `PRODUCT` | `stellar` builds the Stellar app on its own |

## Transactions on testnet

On the deployed contract
[`CCAG…DXVT`](https://stellar.expert/explorer/testnet/contract/CCAGTZEHDKBEUGOWTGTXGBOTJ3CF2GAP4NAYMK3UN6ALM7UFJA65DXVT):

| Step | Transaction hash |
| --- | --- |
| Deploy the contract | [`9fdc7a03051aaa6dabc8ae52eeaffccbb82781f072935aaa2a64e97df993d049`](https://stellar.expert/explorer/testnet/tx/9fdc7a03051aaa6dabc8ae52eeaffccbb82781f072935aaa2a64e97df993d049) |
| Create a household passkey wallet | [`869ec7348f9693e29a09dd1d9940ea7e92ef406ee0f36476c66f97a06ab7f21c`](https://stellar.expert/explorer/testnet/tx/869ec7348f9693e29a09dd1d9940ea7e92ef406ee0f36476c66f97a06ab7f21c) |
| Register its device and meter key | [`dce13a5cc8bf382044f23100d7ff73a92f1e601d62e0c5df43031d8295dccbf0`](https://stellar.expert/explorer/testnet/tx/dce13a5cc8bf382044f23100d7ff73a92f1e601d62e0c5df43031d8295dccbf0) |
| Open a round (deposit and winners) | [`63862bc4859f5964003c9f05936d42673e0f155e9a6eae96e5a96c29adbd2c55`](https://stellar.expert/explorer/testnet/tx/63862bc4859f5964003c9f05936d42673e0f155e9a6eae96e5a96c29adbd2c55) |
| Settle it (signed reading checked, payment) | [`5fe20abc94101d82fe15e1a2080b0d842f0d6fe196eb8ae0757ef9d246530ba7`](https://stellar.expert/explorer/testnet/tx/5fe20abc94101d82fe15e1a2080b0d842f0d6fe196eb8ae0757ef9d246530ba7) |

**Verified source.** [StellarExpert](https://stellar.expert/explorer/testnet/contract/CCAGTZEHDKBEUGOWTGTXGBOTJ3CF2GAP4NAYMK3UN6ALM7UFJA65DXVT) shows this contract's
source as verified: the deployed file (hash `12edefecca31205b5a3c78b1c414f5e581c7f1cee54465b55ce3950f1ad1a265`) is the one
[built on GitHub](https://github.com/Amentinho/flexgrid/actions/runs/51373974289) from commit `fd3dad1`, with a
[build attestation](https://github.com/Amentinho/flexgrid/attestations) and a
[release](https://github.com/Amentinho/flexgrid/releases/tag/contract-v1_stellar_flex-escrow_pkg0.1.0_cli30.1.0). This
shows which source the code was built from, not that the code is safe: it is unaudited. The release's tag sits on
`main`'s commit because the build workflow creates it there; the commit that was built is `fd3dad1`.

## Privacy

Everything the contract knows is public. For each household anyone can read:

- its wallet address, its passkey's public key and credential id, its device type and its meter's public key;
- its total earnings and its last 3 receipts: normal use, use during the event, kWh saved, price, amount and time;
- every past offer and reading, in the transaction history, even after the contract has overwritten its own copy.

**Why it matters.** For a real home, consumption by time of day can show when people are in, asleep or away, and what
they own. An address is only a pseudonym: one link to a person (an exchange account, a shared payment, a screenshot of
a receipt) exposes the whole history, and nothing written to a ledger can be erased. In the EU such data is personal
data. Anonymous labels in the buyer view do not change what is on chain. Here it is harmless only because the
households and meters are simulated.

**Planned, not built.** Keep readings off chain and put on chain only a commitment to them and the amount to pay; use a
new payout address over time, or pay households in batches. Proving off chain that a signed reading matches the
payment, without showing it (a zero-knowledge proof), is an idea we have not designed.

## The problem

A home's flexible demand is too small to sell on its own, and a promise to use less is worth nothing unless someone can
check it and pay for it. ACER reports that [more than 70% of EU households have no dynamic-price
contract](https://www.acer.europa.eu/monitoring/MMR/barriers-demand-response-2025), so most have little reason to
shift their use.

Spain already pays for demand response: its grid operator
[reports assigning 2,068 MW](https://www.ree.es/es/nota-de-prensa/2026/11/subasta-srad-asigna-2068-mw-potencia-primer-semestre-2027)
in its auction for the first half of 2027, where an offer must be at least 1 MW, alone or aggregated. That is far beyond
one home: a home can only take part through someone who pools many of them.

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
- **A buyer view** (`/stellar/buyer`): kWh saved, EURC paid, average cost per kWh saved and receipts, from the last 12
  rounds, which are what the contract keeps.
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

## Earlier work (before 14 Dec)

Before 14 December 2026 (commits of 5 and 6 December) this repository held an energy flexibility market built on
**Hedera, ENS and Bloxchain**: the grid planning from Red Eléctrica data, the device models and meter simulator, the
bidding rules and reverse auction, and the first dashboard. It is described in [`docs/hedera/README.md`](docs/hedera/README.md) and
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
- **At runtime** the code can ask Claude to word a device agent's bid, with fixed rules taking over without it. That path
  has not been run on the Stellar deployment, which has no API key. The judge demo uses the fixed rules only.

The AI usage of the earlier work is described in [`docs/hedera/README.md`](docs/hedera/README.md#ai-usage).
