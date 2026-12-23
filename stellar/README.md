# FlexEscrow on Stellar

A Soroban contract that pays for demand flexibility per kWh. The operator deposits EURC or a test token and names the
winners; each winner's meter signs what the device would normally have used and what it did use; a verifier submits the
readings; the contract checks every signature, pays `kWh x price` for the difference and returns the rest.

**The meters are simulated, and the demo server holds their signing keys.** No real meter is read. The `/stellar` screens of the web app use this contract;
the rest of the app settles on Hedera and is unchanged.

## Web app

| Screen | What it does |
|---|---|
| `PRODUCT=stellar` | A build setting: `/` opens this app, and the Hedera and ENS pages and APIs are not served |
| `/stellar/buyer` | For the buyer: kWh saved, EURC paid, average cost per kWh and receipts, from the rounds the contract keeps. Participants are labelled anonymously |
| `/stellar/demo` | The judge demo: one button, plain-language steps, Marta (a fictional household) is paid for pausing her EV. Fixed bidding rules, so it needs no AI service |
| `/stellar` | Runs a round: grid need, agent bids, auction, winners recorded in the contract, simulated meter, verifier settles |
| `/stellar/replay` | Replays one real Spanish peak day, morning and evening: **real grid data, simulated meters** |
| `/stellar/receipt/...` | One payout: normal and actual use, kWh saved, price, amount, the meter signature checked in your browser, and the settlement transaction |
| `/stellar/home` | A phone screen: create a passkey wallet, get your own demo device, see the balance and payouts |

The code is in `src/lib/stellar/`, `src/app/stellar/`, `src/app/api/stellar/` and `tests/stellar/`. Grid planning, the
auction and the device models are shared with the Hedera market.

- **Each household has its own demo device.** It is registered in contract storage once, by the request that creates
  the wallet, and nobody can change it, the operator included. One visitor cannot take over another's device.
- **History does not depend on events.** Each account keeps its last 3 payouts, and the contract keeps the last 12
  rounds, all in contract storage. RPC nodes drop events after about a week.
- **Wallet:** an OpenZeppelin smart account made with [Smart Account Kit](https://github.com/stellar/smart-account-kit),
  which is **unaudited**. The server pays its creation fee and accepts only that account code with one passkey.
  "I already have a wallet" derives the address from the passkey id; it is not a login, since balances are public.
  The screen only shows money; it does not send it.
- **Limits:** at most 3 EURC per round, 120 s between rounds and 30 rounds a day for visitors. The admin token
  (`ADMIN_TOKEN`) is not limited.
- **One server holds the operator and verifier keys** in this demo: separate roles, not separate parties.

### The replay

`data/fixtures/stellar-replay-day.json` holds one real day of the Spanish peninsular grid from Red Eléctrica's
[REData API](https://www.ree.es/en/datos/apidata): spot price, demand and CO2. It keeps times of day, no date.
`npm run stellar:replay-data -- <yyyy-mm-dd>` records another day. Devices, meters and the outdoor temperature are
simulated or assumed. Replayed rounds are marked on chain, so they are labelled wherever they are listed.

### Set it up

Needs Node 22.12 or later.

```bash
npm run stellar:setup     # keys into .env, funds them, deploys the contract (testnet EURC)
npm run stellar:round     # optional: one round from the command line
npm run vercel:env        # copies .env to the Vercel project, then redeploy
```

Send testnet EURC to the operator address the setup prints, from [faucet.circle.com](https://faucet.circle.com)
(Stellar testnet). `npm run stellar:setup -- --test-token` uses a self-issued TEUR token instead. A passkey belongs to
one web address, so create wallets on the address you will demo from.

## Calls

| Call | Who authorises | Effect |
|---|---|---|
| `register(account, device, meter)` | operator | Gives an account its device and meter key, once. Only registered accounts can win |
| `open(token, deposit, deadline, replay, offers)` | operator | Stores the winners, moves the deposit in, returns the round id |
| `settle(id, [{normal_wh, used_wh, signature}, ...])` | verifier | Checks each meter signature, pays each winner and returns the remainder, once, up to the deadline |
| `refund(id)` | operator | Returns the deposit if no settlement arrived by the deadline |
| `claim(account, token)` | anyone | Retries payments that failed; they can only go to the account they are owed to |
| `rounds`, `get_round`, `account`, `reading_message`, `owed`, `stats`, `roles` | read only | What the screens show |

Energy is in watt-hours and money in the token's smallest units. A payment is
`price_per_kwh * min(normal_wh - used_wh, committed_wh) / 1000`, rounded down. A round holds at most 4 winners.

## Signed readings

Each account is registered with its device and the public key of that device's meter (ed25519). A meter signs the XDR of
`("reading", network id, contract, round id, account, device, normal_wh, used_wh)`; the contract's `reading_message`
returns those bytes. The contract rejects the whole settlement if any signature does not match, so a changed figure, another
device's reading, or a reading from another round or contract moves no money.

What this shows and what it does not: the contract pays only for figures signed by the registered key, and the verifier
cannot alter them. It does **not** show that the figures are true. Here the meter is a simulator and **the demo server
holds its key** (every key is derived from `STELLAR_METER_SECRET`), so the server could sign anything. In a real
deployment the key would live inside the meter and never leave it.

"Normal use" is what the simulator says the device would have drawn in the window without the event. It is a modelled
schedule, not a measured history.

## Fees

Nearly all of a transaction's fee is rent for the contract storage it adds; computation is a rounding error. So the
contract keeps a fixed amount of storage:

- rounds live in 12 slots that are reused, with a fixed size whatever the number of winners;
- each account has one entry, created at full size;
- entries are kept for 30 days from their last write (afterwards they are archived and can be restored).

Measured on testnet with a trial deployment (before meter signatures were added; they add computation, and 64 bytes per stored receipt):

| Transaction | Fee (XLM) |
|---|---|
| Register a household | 0.21 |
| Open a round, filling a slot for the first time (first 12 rounds) | 0.27 |
| Open a round, reusing a slot | 0.001 to 0.002 |
| Settle | 0.002 to 0.003 |

The contract's first round also paid 19.7 XLM to extend the contract code's lifetime; that recurs when fewer than 20
days are left. **Rent moves a lot:** testnet charges more as its total storage grows, and the same transaction has
varied more than a hundredfold within a day. Compare figures taken at the same time only.

## Trust model

- The verifier cannot send money elsewhere, cannot change a signed reading, and cannot push a payment above the
  committed energy. It can fail to submit, and then the deposit goes back to the operator after the deadline.
- The meter key is trusted for the figures, within that limit.
- The operator cannot take a deposit back before the deadline. If the verifier never settles, winners are not paid and
  the operator gets the deposit back.
- The operator chooses winners, prices and the token. Winners should check them on chain (`get_round`).
- The contract has no upgrade or admin function. Operator and verifier are fixed at deployment and must differ.

This differs from the Hedera `FlexEscrow` (`../contracts/`): there is no bond and no 90% threshold.

## Testnet deployments

Current contract (reused storage, meter-signed readings, source verified on StellarExpert), paying in testnet EURC:
[`CCAGTZEHDKBEUGOWTGTXGBOTJ3CF2GAP4NAYMK3UN6ALM7UFJA65DXVT`](https://stellar.expert/explorer/testnet/contract/CCAGTZEHDKBEUGOWTGTXGBOTJ3CF2GAP4NAYMK3UN6ALM7UFJA65DXVT),
code hash `12edefecca31205b5a3c78b1c414f5e581c7f1cee54465b55ce3950f1ad1a265`. A round on it:
[open](https://stellar.expert/explorer/testnet/tx/63862bc4859f5964003c9f05936d42673e0f155e9a6eae96e5a96c29adbd2c55),
[settle with a signed reading](https://stellar.expert/explorer/testnet/tx/5fe20abc94101d82fe15e1a2080b0d842f0d6fe196eb8ae0757ef9d246530ba7).

The file in `artifacts/` is the one GitHub built: pushing a `release/contract-...` branch runs
[`release.yml`](../.github/workflows/release.yml), which builds it with the repository stamped in, publishes a release
and attests it. An identical build of the same source without that stamp,
[`CCYZP2WQPEAP757P3RYCK7A3VAQIO6HSB2DMBULMMSQ5D5SD7TYCQJ5Q`](https://stellar.expert/explorer/testnet/contract/CCYZP2WQPEAP757P3RYCK7A3VAQIO6HSB2DMBULMMSQ5D5SD7TYCQJ5Q), was used before.

The web app deployed from `main` runs an earlier version,
[`CDVQBJZRPNC4F3HNY43URBZFLEDFISZ4UI7E447SWIFKRTZG7GHPH2FR`](https://lab.stellar.org/r/testnet/contract/CDVQBJZRPNC4F3HNY43URBZFLEDFISZ4UI7E447SWIFKRTZG7GHPH2FR).

The first version and the round run on it:

| What | Value |
|---|---|
| Contract | [`CDCSQBCIUPWMVEOPUPOWOM34TSR6GH7GJS4FKNXMODBHQML6JF3PUS3K`](https://lab.stellar.org/r/testnet/contract/CDCSQBCIUPWMVEOPUPOWOM34TSR6GH7GJS4FKNXMODBHQML6JF3PUS3K) |
| Wasm hash | `fcdd4a9a1abd7d8fd1b1cb9abd01930c89aa1f30b06a008d22bf178363a3ba8f` |
| Operator | `GBSIEYTPFLA6U662VUZNPOSXXCXCEWNEKUQM7RXXT5TIPKOD2C3HNBS2` |
| Verifier | `GDPHATA4KGP7HJS6AHYPFTIDGJHRZD7CPHGZWWCB6HAZ227OY4VCGU2X` |
| Token | TEUR, a test token issued for this run: `CAIMPJ2E3QW6CCXWOSDRZYMIS6SKLHAER6M4RSO7IT6IMK2BSDZXPV7G` |

One round: 10 TEUR deposited, two winners at 0.2 TEUR per kWh (simulated: EV 8 of 8 kWh, water heater 2.4 of 3 kWh),
2.08 TEUR paid and 7.92 returned.

| Step | Transaction |
|---|---|
| Deploy | [ec6ea59d](https://stellar.expert/explorer/testnet/tx/ec6ea59de9e876294f5419c44e6f550c738613f4967526beee1e87d2add9fe4b) |
| Open | [44358928](https://stellar.expert/explorer/testnet/tx/4435892866eeb916070b1a2bf4da62d73b98970f5d04c78a25ec8ded26041ef9) |
| Record the EV | [2b0c379b](https://stellar.expert/explorer/testnet/tx/2b0c379b74919b2a9c3af89b99e7d3fdd30305fc41e7292e0b21bac8bff72286) |
| Record the water heater | [b467a913](https://stellar.expert/explorer/testnet/tx/b467a9135841087121bcf1f50aa28d7e33c321e1ce4486473012b8d0891128d1) |
| Settle (sent by the verifier) | [761a7721](https://stellar.expert/explorer/testnet/tx/761a7721e6cdfcaf262b45d005db8accd420b527586059c645479e952f6bb676) |

In the same run the contract refused a winner without a trustline and a second settlement, and a settlement without the
verifier's key could not be signed.

## Run it

Needs Rust with the `wasm32v1-none` target and the [Stellar CLI](https://developers.stellar.org/docs/tools/cli).

```bash
cargo test
stellar contract build   # then copy the .wasm from target/ into artifacts/, which `npm run stellar:setup` deploys
```

Tested with Stellar CLI 30.1.0 and `soroban-sdk` 30.1.0.

## Keeping the demo funded

What one visitor costs, from transactions on testnet:

| Action | Paid by | XLM | EURC |
| --- | --- | --- | --- |
| Judge demo, one run | operator | about 0.08 while testnet rent is low | about 0.9, paid to the winners |
| New household wallet | sponsor | about 14.5 when rent was high | none |
| Extending the contract code's lifetime, when under 20 days are left | operator | about 20 when rent was high | none |

XLM is not the limit: the operator and the sponsor each hold over 9,000 XLM, which covers hundreds of wallets and
thousands of runs. Testnet rent has moved more than a hundredfold within a day, so check before relying on it.

EURC is the limit: every 10 EURC is about 11 demo runs, and the demo allows 30 rounds a day. The demo stops with a
plain message when the operator has under 2 EURC. To refill, on a machine with the `.env` from setup:

```bash
npm run stellar:topup
```

It returns what the four fleet accounts were paid to the operator (money paid to household wallets stays there). For
new EURC, use [faucet.circle.com](https://faucet.circle.com) (Stellar testnet) and send it to the operator. Add
`-- --xlm` for one Friendbot grant of XLM to the operator.

## If testnet is reset

A reset erases every account and contract. Testnet's [network page](https://developers.stellar.org/docs/networks)
says there are no more resets scheduled for 2026 and that 2027 dates are not announced yet; they are announced at least
two weeks ahead on [dashboard.stellar.org](https://dashboard.stellar.org). To recover: delete `STELLAR_CONTRACT_ID`
from `.env`, run `npm run stellar:setup` (it funds the same keys again and deploys a new contract), send EURC to the
operator, put the new contract ID in the Vercel project and redeploy. Household wallets have to be created again, and
the passkey wallet step also depends on Smart Account Kit's testnet contracts being deployed again.
