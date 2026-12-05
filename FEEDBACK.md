# Bloxchain builder feedback

Feedback from building FLEXGRID's governed payout leg on Bloxchain Protocol (`@bloxchain/sdk` 2.0.2, `@bloxchain/contracts` 2.0.0, official Sepolia deployment). Technical notes with more detail are in [`docs/research/findings.md`](docs/research/findings.md); the code is in [`src/lib/blox/`](src/lib/blox/) and [`scripts/blox-setup.ts`](scripts/blox-setup.ts).

## What we built

A BasicAccount minted from the official BasicFactory on Sepolia ([`0x202dbA086191EB7e91D422f17Ea3c15C185404B5`](https://sepolia.etherscan.io/address/0x202dbA086191EB7e91D422f17Ea3c15C185404B5)) that pays rewards to energy-flexibility agents:

- **Four actors, split authority.** The grid agent holds a custom role that can only *request* a reward (`executeWithTimeLock`). The market operator (owner) signs an EIP-712 meta-approve to release it. A separate broadcaster key submits the signed approval and pays the gas. A human's own wallet is the recovery role.
- **A custom registered function**, `flexgridReward(bytes32)`, called on the agent's address with the reward as the value. The memo is the market round id.
- **Allowlist = the agents' ENS names.** The target whitelist for that selector is kept equal to the load agents listed in the market's ENS fleet record. When an agent is pruned from ENS it is removed from the allowlist in the same round, and a readmit adds it back.
- **Allowed:** a reward to a fleet agent, approved by the owner and paid ([tx](https://sepolia.etherscan.io/tx/0xcea48a5de4b0c95de798567c3ed3818dfd9bc053608f6687cb326f75b0911b11)).
- **Rejected:** a reward to an address outside the fleet, reverted by the account with `TargetNotWhitelisted` ([tx](https://sepolia.etherscan.io/tx/0xfed15c4f48388a8a6267eb8c6910854e87894d1bc130fdd7a9814ee723905af5)).

## What worked well

- **The model fits agents.** Per-selector roles, a target allowlist and request/approve as separate steps map directly onto "the agent may ask, a human decides, and only these recipients". We didn't need to write a contract.
- **The official address catalog shipped in `@bloxchain/contracts`.** `resolveOfficialNetwork`, `getOfficialBasicMint` and `basicFactorySendGasLimit` meant no hard-coded addresses. The catalog matched the GitHub `official-deployed-addresses.json` exactly.
- **`explainError`** turned reverts into names like `TargetNotWhitelisted`, which we log and show in the UI as they are.
- **`simulationMode` on transaction options** let us send a request we knew would fail, so the refusal is a mined, reverted transaction anyone can open, not only a failed simulation.
- **Typed SDK classes** (`GuardController`, `RuntimeRBAC`, `MetaTransactionSigner`) and readable contract source in the npm package. When the docs and the SDK disagreed, the source settled it.

## Friction, roughly in the order we hit it

1. **Docs describe SDK 1.x; npm ships 2.x.** The releases page and many examples are still 1.x. Differences we hit:
   - `encodeCreateRole(client, def, name, maxWallets)` takes no permissions; grants are a separate action.
   - Meta-transactions are signed as EIP-712 typed data (`signMetaTransactionWithWallet`).
   - `createMetaTxParams` takes a duration in seconds.

   A 2.x migration page with before/after snippets would have saved hours.
2. **BasicAccount disables attached payments.** `executeWithPayment` reverts `NotSupported`, and attached-payment recipient allowlist entries are rejected. That was our first design, and we found the limit only by reverting on-chain. Please say it on the BasicAccount page, with the recommended pattern for "pay ETH to an allowlisted address".
3. **A meta-transaction can succeed while its inner operation fails.** The outer transaction mines with status success, but the account records the operation as FAILED (out of gas inside, missing permission). We only noticed by decoding the account's events, then found the SDK's `assertInnerSuccess`, which we now call after every meta-transaction. It deserves a prominent place in the meta-transaction docs; an opt-in mode that makes the outer call revert when the inner call fails would prevent silent misconfiguration altogether.
4. **Gas estimation picks the cheap failure path.** Auto-estimating the outer gas for config batches settles on the branch where the inner call runs out of gas, so the transaction "succeeds" with a FAILED inner operation. We had to:
   - simulate the inner call as the account;
   - set the inner limit to about twice the measured use;
   - pass an explicit outer limit.

   A recommended gas recipe in the docs would help.
5. **Large role-config batches.** A six-action batch (create role, add wallet, several grants) failed inside the account even though an `eth_call` simulation as the account passed. Splitting it into small batches of one to two actions worked every time. Is there a known per-batch limit?
6. **Three things needed for one action.** Each action needs:
   - a registered function schema;
   - a whitelisted target for that selector;
   - role permissions on both the execution selector and its handler selector.

   Missing any one of them fails in a different way. A single "checklist for a custom action" page with one worked example (register → whitelist → grant → request → approve) would make this much easier.
7. **Role-gated reads.** View calls such as the whitelist and role permissions revert unless the caller holds a role, so a public dashboard needs to read as a role holder. Worth stating on the read API pages.
8. **Time lock vs meta-approve.** The time lock (1–90 days) applies to the direct approve path; the owner's meta-approve releases a request immediately. That is what we wanted, but the docs could say plainly which paths honour the time lock.
9. **Supported networks.** The networks page and the glossary disagree on which networks have official deployments. Hedera isn't mentioned; we would have preferred to keep everything on Hedera testnet, so we put the governed account on Sepolia next to our ENS names.
10. **This feedback form** is linked from the prize page but not from the docs. The docs' support page points to GitHub Issues/Discussions.

## Suggestions

- A 2.x migration guide and refreshed examples.
- Feature `assertInnerSuccess` / `readInnerOutcomes` in every meta-transaction example, or add a strict mode that reverts the outer call.
- A gas guide for meta-transaction batches, or SDK defaults that don't under-estimate.
- A cookbook recipe: "agent requests a payment to an allowlisted recipient, human approves", using BasicAccount.
- A public read mode or a documented reader role for dashboards.
