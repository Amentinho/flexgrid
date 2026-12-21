#!/usr/bin/env bash
# Deploys FlexEscrow to Stellar testnet and runs one round end to end.
# The energy figures are SIMULATED: no real meter is read.
#
#   ./scripts/testnet-round.sh                      # new contract, own test token (TEUR)
#   ASSET=EURC:G... ./scripts/testnet-round.sh      # another asset; the operator must already hold it
#   CONTRACT=C... ./scripts/testnet-round.sh        # reuse a deployed contract
#
# Keys are created by the Stellar CLI and kept in its config folder, never in this repo.
set -euo pipefail
cd "$(dirname "$0")/.."
NET=${NET:-testnet}           # a network name the Stellar CLI knows
PRICE=2000000                  # token units per kWh (7 decimals): 0.2
DEPOSIT=${DEPOSIT:-100000000}  # 10 tokens
ROUND=${ROUND:-$(date +%s)}
EV_COMMIT=8000; EV_SAVED=8000              # Wh
BOILER_COMMIT=3000; BOILER_SAVED=2400      # Wh

for k in operator verifier issuer ev boiler no-trustline; do
  name="flex-$k"
  stellar keys address "$name" >/dev/null 2>&1 || stellar keys generate "$name"
  # Friendbot refuses an account that already exists; any real failure shows up at the next transaction.
  curl -s -o /dev/null "https://friendbot.stellar.org/?addr=$(stellar keys address "$name")" || true
done
addr() { stellar keys address "flex-$1"; }

ASSET=${ASSET:-TEUR:$(addr issuer)}
for k in operator ev boiler; do
  stellar tx new change-trust --source-account "flex-$k" --line "$ASSET" --network $NET >/dev/null
done
if [[ $ASSET == TEUR:* ]]; then
  stellar tx new payment --source-account flex-issuer --destination "$(addr operator)" \
    --asset "$ASSET" --amount "$DEPOSIT" --network $NET >/dev/null
fi
TOKEN=$(stellar contract id asset --asset "$ASSET" --network $NET)
stellar contract asset deploy --asset "$ASSET" --source-account flex-operator --network $NET >/dev/null 2>&1 || true

stellar contract build >/dev/null 2>&1
CONTRACT=${CONTRACT:-$(stellar contract deploy --wasm target/wasm32v1-none/release/flex_escrow.wasm \
  --source-account flex-operator --network $NET -- --operator "$(addr operator)" --verifier "$(addr verifier)")}

call() { local who=$1; shift; stellar contract invoke --id "$CONTRACT" --source-account "flex-$who" --network $NET --send=yes -- "$@"; }
balance() { stellar contract invoke --id "$TOKEN" --source-account flex-operator --network $NET -- balance --id "$1" 2>/dev/null; }
show() { for k in operator ev boiler; do echo "  $k $(balance "$(addr $k)")"; done; echo "  contract $(balance "$CONTRACT")"; }
refused() { local label=$1; shift; local out; if out=$("$@" 2>&1); then echo "UNEXPECTED: $label was accepted"; exit 1; fi
  echo "refused: $label"; grep -m2 -E 'Error|error|Missing signing key' <<<"$out" | cut -c1-200; }

echo "contract $CONTRACT"
echo "token    $TOKEN ($ASSET)"
echo "round    $ROUND"
echo "balances before:"; show

echo "== open";   call operator open --id "$ROUND" --token "$TOKEN" --deposit "$DEPOSIT" --deadline $(($(date +%s) + 86400))
echo "== record winners"
call operator record_winner --id "$ROUND" --winner "$(addr ev)" --price_per_kwh $PRICE --committed_wh $EV_COMMIT
call operator record_winner --id "$ROUND" --winner "$(addr boiler)" --price_per_kwh $PRICE --committed_wh $BOILER_COMMIT
refused "a winner without a trustline" call operator record_winner --id "$ROUND" --winner "$(addr no-trustline)" --price_per_kwh $PRICE --committed_wh 1000

SAVED="[[\"$(addr ev)\",$EV_SAVED],[\"$(addr boiler)\",$BOILER_SAVED]]"
refused "settle without the verifier's signature" call operator settle --id "$ROUND" --saved "$SAVED"
echo "== settle (SIMULATED readings, signed by the verifier)"
call verifier settle --id "$ROUND" --saved "$SAVED"
refused "a second settlement" call verifier settle --id "$ROUND" --saved "$SAVED"

echo "balances after:"; show
call operator get_round --id "$ROUND"
