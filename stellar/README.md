# FlexEscrow on Stellar

A Soroban contract that pays for demand flexibility per kWh. The operator deposits EURC or a test token, records the
winners, a verifier authorises the energy each one saved, and the contract pays `kWh x price` and returns the rest.

The energy figures are **simulated**: no real meter is read. The web app in this repo still settles on Hedera and is
not connected to this contract.

## Calls

| Call | Who authorises | Effect |
|---|---|---|
| `open(id, token, deposit, deadline)` | operator | Moves the deposit into the contract |
| `record_winner(id, winner, price_per_kwh, committed_wh)` | operator | Stores the winner; the deposit must cover everyone in full |
| `settle(id, [(winner, saved_wh), ...])` | verifier | Pays each winner and returns the remainder, once, up to the deadline |
| `refund(id)` | operator | Returns the deposit if no settlement arrived by the deadline |
| `claim(id, account)` | anyone | Retries a payment that failed; it can only go to the account it is owed to |

Energy is in watt-hours and money in the token's smallest units. A payment is
`price_per_kwh * min(saved_wh, committed_wh) / 1000`, rounded down. A round holds at most 10 winners.

## Trust model

- The verifier cannot send money elsewhere and cannot push a payment above the committed energy, but is trusted for
  the figures within that limit.
- The verifier's authorisation covers the exact round and figures (Soroban `require_auth`).
- The operator cannot take a deposit back before the deadline. If the verifier never settles, winners are not paid and
  the operator gets the deposit back.
- The operator chooses winners, prices and the token. Winners should check them on chain (`get_round`).
- The contract has no upgrade or admin function. Operator and verifier are fixed at deployment and must differ.

This differs from the Hedera `FlexEscrow` (`../contracts/`): there is no bond and no 90% threshold.

## Testnet deployment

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
./scripts/testnet-round.sh
```

The script creates testnet keys in the Stellar CLI's config folder (never in this repo), funds them with Friendbot,
deploys and runs one round. `ASSET=EURC:GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO` uses Circle's testnet
EURC instead (first get some for the operator from [faucet.circle.com](https://faucet.circle.com)), and
`CONTRACT=C...` reuses a deployed contract.

Tested with Stellar CLI 30.1.0 and `soroban-sdk` 30.1.0.
