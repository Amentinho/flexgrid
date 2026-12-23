# DoraHacks submission text

**Name:** FLEXGRID

**One line:** Households get paid for using less at peak time, and a Soroban contract pays only against a reading signed by the device's meter.

**Description**

At the most expensive hour of the day an EV can stop charging for a while. FLEXGRID pays its household for that, and
pays against evidence: the device's meter signs what it would normally have used and what it did use, and the contract
checks that signature before any money moves. A changed figure, another device's reading or a replayed one is rejected.

A buyer (in practice an aggregator or electricity retailer) locks testnet EURC in the contract with the winning offers.
After settlement the household has a receipt its browser can re-check, and the buyer sees kWh saved, EURC paid and the
average cost per kWh for the rounds the contract keeps. A household signs up with a passkey and pays no fees.

Try it from a phone: one button runs a round and explains each step.

**What is real:** the contract, the transactions, the signature checks, the passkey wallet, public Spanish grid data.
**What is not:** the meters are simulated and the demo server holds their keys; "normal use" is modelled; "Marta" is
fictional; testnet money has no value; there are no users or partners yet. Everything on chain is public, which real
households would need fixed first.

**Why Stellar:** EURC on chain, native ed25519 verification, passkey smart accounts, sponsored fees, and fees small
enough to pay for a few kWh.

**Built before 14 December:** the grid planning, device simulator and auction, first built for a Hedera version.
**Built since:** the Soroban contract, signed readings, the Stellar app, receipts, the buyer view, the demo and the
passkey wallet.

**AI:** built with Claude Code, directed by a project owner who is not a developer.

**Links:** demo https://flexgrid-stellar.vercel.app/stellar/demo · code
https://github.com/Amentinho/flexgrid/tree/stellar · contract
`CCAGTZEHDKBEUGOWTGTXGBOTJ3CF2GAP4NAYMK3UN6ALM7UFJA65DXVT` (testnet, source verified on StellarExpert)
