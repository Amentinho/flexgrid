# DoraHacks submission text

**Name:** FLEXGRID

**One line:** Households get paid for using less at peak time, and a Soroban contract pays only against a meter-signed reading.

**Description**

At the most expensive hour of the day an EV can stop charging for a while. FLEXGRID pays its owner for that.

A buyer (in practice an aggregator or electricity retailer) locks testnet EURC in a Soroban contract with the winning
offers. The device's meter signs what it would normally have used and what it did use. The contract checks the signature,
pays kWh saved × price and returns the rest. The household signs up with a passkey, pays no fees, and gets a receipt for
every payout that its browser can re-check.

Try it from a phone: one button runs a round and explains each step.

**What is real:** the contract, the transactions, the signature checks, the passkey wallet, public Spanish grid data.
**What is not:** the meters are simulated and the demo server holds their keys; "Marta" is fictional; testnet money has
no value; there are no users or partners yet.

**Why Stellar:** EURC on chain, native ed25519 verification, passkey smart accounts, sponsored fees, and payments small
enough to make sense for a few kWh.

**Built before 14 December:** the grid planning, device simulator and auction, first built for a Hedera version.
**Built since:** the Soroban contract, signed readings, the Stellar app, receipts, the demo and the passkey wallet.

**AI:** built with Claude Code, directed by a project owner who is not a developer.

**Links:** demo (not live yet) `https://flexgrid-stellar.vercel.app/stellar/demo` · code
`https://github.com/Amentinho/flexgrid` · contract
`CCYZP2WQPEAP757P3RYCK7A3VAQIO6HSB2DMBULMMSQ5D5SD7TYCQJ5Q` (testnet)
