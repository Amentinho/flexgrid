# Research findings

Notes from reading the official docs before writing SPEC.md. Each item says where it came from. "Unverified" means it was not found in the docs read and must be checked before code depends on it.

Note on method: the `hedera-docs` MCP server was **not connected** in the session that produced these notes, so Hedera facts come from docs.hedera.com pages and npm registry metadata instead.

## Hedera

- **JS SDK package:** `@hiero-ledger/sdk` (npm latest 2.91.x). `@hashgraph/sdk` still exists (2.81.x) but the Agent Kit peer-depends on `@hiero-ledger/sdk ^2.90.1`. Use `@hiero-ledger/sdk`.
- **Agent Kit:** `@hashgraph/hedera-agent-kit` (v4.x) with framework adapters `@hashgraph/hedera-agent-kit-ai-sdk` (`HederaAIToolkit`, peer `ai ^7`), `-langchain` (`HederaLangchainToolkit`), `-mcp` (`HederaMCPToolkit`). Built-in plugins: core account, account query, consensus (create topic, submit message), consensus query, token (create/mint/transfer fungible and NFT), token query, EVM, misc/transaction query. `AgentMode.AUTONOMOUS` shown in docs; RETURN_BYTES mode exists but enum spelling unverified. Exact tool names: see `docs/HEDERAPLUGINS.md` in hashgraph/hedera-agent-kit-js (not yet read). Source: docs.hedera.com/solutions/ai/agent-kit/plugins.md
- **HTS:** `TokenCreateTransaction` (`setTokenName`, `setTokenSymbol`, `setTreasuryAccountId`, `setInitialSupply`, `setAdminKey`, …). Treasury key signs. Keys not set at creation cannot be added later. `TokenAssociateTransaction` (account key signs). Accounts have `maxAutoAssociations` (0 none, -1 unlimited, >0 cap).
- **HCS:** `TopicCreateTransaction` (`setSubmitKey` makes the topic private-write, memo ≤100 bytes; no admin key = immutable). `TopicMessageSubmitTransaction`. **Max 1024 bytes per message** (chunking up to 20 chunks by default). ~$0.0001 per submit.
- **Mirror node:** testnet REST base `https://testnet.mirrornode.hedera.com/api/v1/`. Topic-message and token-balance endpoint paths are listed in the API reference but exact paths/params unverified.
- **Testnet funding:** portal.hedera.com (1000 HBAR initial, daily refill) or faucet (100 HBAR / 24h, auto-creates account from an EVM address; ECDSA supported).
- **HashScan:** hashscan.io supports testnet. Per-entity URL patterns not documented in pages read — verify by opening one.
- **Scheduled transactions:** `ScheduleCreateTransaction` can wrap a `TransferTransaction`; it executes once all required signatures are collected via `ScheduleSign` (or at expiry with wait-for-expiry). No conditional/oracle trigger — "release on verification" would be modelled as the verifier being a required signer.
- **x402:** Hedera supports the `exact` scheme for HBAR and HTS tokens; package `@x402/hedera` (npm 2.33.x).
- **HCS-14:** "Universal Agent ID" standard (hol.org/docs/standards/hcs-14). Not read in detail.

## ENS

- **ENSIP-25** (draft) AI Agent Registry ENS Name Verification: text key `agent-registration[<ERC-7930 registry>][<agentId>]` = `"1"`. Pairs with an on-chain registry such as ERC-8004.
- **ENSIP-26** (draft) Agent Text Records: `agent-context` (free-form text/markdown/JSON) and `agent-endpoint[<protocol>]` with protocols `mcp`, `a2a`, `web`.
- **ENSIP-28** (draft) Name Owned Accounts: `accounts[<chainId>]` list + per-account proof `accounts[<chainId>][<account>]` = `abi.encode(expiresAt, signature)` over an EIP-712 message (domain "ENS Name Owned Accounts" v1). EOAs, ERC-1271, ERC-6551 only. An owned account is explicitly *not* a payment address.
- **ENSIP-31** (draft) Payment Preferences: `payment-preference` = concatenated ERC-7930 interoperable addresses (tokens, or native asset = chain id with empty target), ordered by preference. Docs say it is set as an ENSIP-24 *data* record (`setData`) — ENSIP-24 not yet read.
- **ENSv2 on Sepolia:** the deployments page says Sepolia runs the ENSv2 contracts and Sepolia ENSv1 contracts are no longer in use. Addresses listed (RootRegistry, ETHRegistry, ETHRegistrar, PermissionedResolverImpl, PublicResolverV2, UniversalResolverV2, VerifiableFactory, UserRegistryImpl, MockUSDC/MockDAI). Registration is paid in mock ERC-20s — faucet/registration path unverified.
- **Enhanced Access Control:** per-resource roles, ≤15 holders per role per resource. Resolver role `ROLE_SET_TEXT` grantable via `grantSetterRoles(setter, account)`, optionally scoped to one key. A grant applies to every name served by that resolver instance → per-agent isolation needs **one PermissionedResolver per agent**.
- **Subnames on v2:** resolver-only records, a `UserRegistry` via `setSubregistry()` (token per subname), or reserved entries. `unregister(id)` (needs `ROLE_UNREGISTER`) expires and burns the subname; records persist unless unlinked.
- **ens-cli:** experimental, not on npm (install from pkg.pr.new). Write commands emit unsigned calldata `{to,data,value}`. Commands: `register commit|reveal`, `subregistry deploy|set`, `subname create`, `resolver deploy`, `set text`, `set batch`.
- **viem:** `getEnsText` needs viem ≥2.35 (current 2.58.x). v2 writes take DNS-encoded names (`packetToBytes` from `viem/ens`).
- **Gap:** no ENSIP-9 coin type for Hedera; use the Hedera EVM chain (296 testnet) where an EVM address is needed, or a vendor text key for the `0.0.x` account id.

## Live data (tested with plain GETs, no keys)

| Source | Works without key | Use |
|---|---|---|
| UK Carbon Intensity API (`/intensity`, `/intensity/{from}/fw48h`, `/generation`) | yes | 48h half-hourly carbon forecast + index band → grid stress window |
| Open-Meteo forecast | yes (non-commercial) | outdoor temperature for heat-pump comfort model |
| Energy-Charts (Fraunhofer ISE) `/price`, `/signal` | yes (CC BY 4.0, credit required) | DE day-ahead price, traffic-light signal |
| Elexon BMRS Insights (system prices, MID) | yes | GB price actuals |
| ENTSO-E | needs free token (manual approval) | skip |
| Electricity Maps | needs key | skip |

## Bloxchain (phase 2 only)

- **Versions:** npm `@bloxchain/sdk` 2.0.2, `@bloxchain/contracts` 2.0.0. The docs releases page still describes the 1.x line; v2.0.0 has breaking renames. Docs and code may disagree.
- **Official deployments:** supported-networks page lists Sepolia, Base Sepolia, OP Sepolia, Arbitrum Sepolia, Arc testnet, Robinhood testnet and several mainnets; glossary says Sepolia is the only network with official deployments (conflict). Sepolia addresses published (BasicFactory, BasicAccount template, EngineBlox, definitions libs).
- **Hedera:** not mentioned anywhere. Account mint costs ~16.16M gas via an EIP-1167 clone factory; Hedera EVM's per-transaction gas limit is believed to be below that (unverified) and there is no official factory there → **not feasible on Hedera without self-deploying, which would not use official addresses.**
- **Governed account:** SecureOwnable + RuntimeRBAC + GuardController. Time lock 1–90 days (so the "time-lock review" path cannot complete within a demo; the allowed path must be the meta-tx/role path). Allowlists per function selector ("allowed recipients/payees/contracts"); empty list allows nothing. No per-transaction spending cap documented.
- **Builder Feedback Form:** URL not found in the docs; support page points to GitHub Issues/Discussions.

## Bloxchain v2 in practice (what the live Sepolia build showed)

- **SDK 2.0.2 vs the docs (1.x):** `encodeCreateRole(client, def, name, maxWallets)` takes no permissions (grant them in a separate action); meta-transactions are signed as EIP-712 typed data (`signMetaTransactionWithWallet`); `createMetaTxParams` takes a duration in seconds. Role-gated reads need a caller that holds a role (we read as the owner).
- **BasicAccount disables attached payments:** `executeWithPayment` reverts `NotSupported`, and allowlist entries for the attached-payment recipient are rejected. Our payout is therefore a registered function `flexgridReward(bytes32)` called on the agent's own address with the ETH as the call's value; the target allowlist per selector is the guard.
- **Every action needs three things:** a registered function schema, a whitelisted target for the selector, and role permissions on both the execution selector and its handler selector. Missing any one fails.
- **A meta-transaction can mine "successfully" while its inner work failed.** The outer call succeeds and the account records the inner operation as FAILED. We check the inner outcome after every call.
- **Gas:** the outer gas must not be auto-estimated (the estimate settles on the cheap path where the inner call runs out of gas). We simulate the inner call as the account, set its limit to about twice the measured use, and pass an explicit outer limit.
- **Batch size:** a six-action role-config batch failed inside the account although a simulation as the account passed; split into small batches, each succeeds. Setup is idempotent so it can be re-run.
- **Time lock:** 1–90 days. The owner's meta-approve releases a request immediately and is not held to the time lock, so a live demo uses that path.

## Hedera smart contract (FlexEscrow) in practice
- **SDK fee cap overflow.** `Client.setDefaultMaxTransactionFee` rejects anything above about 21.47 HBAR with "must be non-negative": the SDK (`@hiero-ledger/sdk` 2.91.0) checks `toTinybars().toInt() < 0`, a 32-bit conversion. A 5 KB contract via `ContractCreateFlow` needed more than 20 HBAR for the create step (the FileCreate and two FileAppends had already cost about 21 HBAR), so the SDK path could not deploy it. Deploying the same bytecode as an EVM transaction through the JSON-RPC relay (`https://testnet.hashio.io/api`, chain 296, the docs' listed endpoint) worked; the mirror node's `/contracts/<evm address>` gives the `0.0.x` id.
- **Long-zero vs alias in HTS calls.** Calling the HTS system contract's `transferFrom` with an account's long-zero address returned `INVALID_ACCOUNT_ID` (15) for accounts that have an ECDSA public-key alias. The docs say EVM value transfers must use the account's main address, which is the alias when set ("Value Transfer Behavior with Account Identifiers"). All FLEXGRID accounts have aliases, so the market reads `evm_address` from the mirror node for every account it hands the contract. The first deployment (`0.0.11748384`) had the grid's long-zero address fixed in its constructor and was replaced by `0.0.11748407`; the grid's allowance on the old one was set to 0.
- **`msg.sender` for SDK `ContractExecute` calls** from an aliased account matched one of the two addresses registered for it (the contract registers both long-zero and alias for settler and approver, so either works).
- **HTS allowances from a contract.** `transferFrom(token, from, to, amount)` on `0x167` spends an allowance granted to the contract with a normal `AccountAllowanceApproveTransaction` (spender = the contract id). Verified on testnet with the agent's bond and the grid's payment.
- **PRNG.** `PrngTransaction().setRange(n)` returns the number in the record's `prngNumber`. Cheap enough to run once per round.

## Hedera Agent Kit: docs vs installed package (v4.2.0)
Checked the JS hooks-and-policies page against the code in `node_modules/@hashgraph/hedera-agent-kit`:
- Tool method names carry a `_tool` suffix in the package (`transfer_fungible_token_tool`); the docs examples use `transfer_hbar`, `delete_account`. Use the exported constants (`TRANSFER_FUNGIBLE_TOKEN_TOOL`).
- `MaxRecipientsPolicy` already covers `transfer_fungible_token_tool` by default in the package; the docs list omits it.
- `AbstractPolicy.shouldBlock*` take `(params, method)` in the package; the docs example shows `(context, params, method)`. `AbstractPolicy` is exported from the package root, not from `/policies`.
- A blocked policy makes the tool return `{ raw: { status: "ERROR", error } }`; it does not throw to the caller. `HcsAuditTrailHook` logs only calls that complete (blocked calls never reach the post-execution hook), so FLEXGRID logs its own `guardrail` events for blocks.

## ENSv2 on Sepolia (checked against docs.ens.domains and the live chain)
- Docs: "Issuing Subnames in ENSv2", "Registry Template", "Verifiable Factory", "ETH Registrar", "For Contract Developers" (from `https://docs.ens.domains/llms-full.txt`; the per-page `.md` URLs return the HTML app shell).
- Plan that fits the docs: register `flexgrid.eth` through the ENSv2 `ETHRegistrar` (commit, wait ≥ 60 s, register; min duration 28 days; price 8 USD/yr for 5+ chars, paid in ERC20), deploy a `UserRegistry` proxy for it through `VerifiableFactory` (salt `keccak256("UserRegistry", namehash, version)`), attach it with `setSubregistry` on the ETH registry, then `register(label, owner, subregistry=0, resolver, roleBitmap, expiry)` one subname per agent. Pruning = `unregister` on our UserRegistry (we keep `ROLE_UNREGISTER` on its root).
- Records: one `PermissionedResolver` proxy per agent (deployed via `VerifiableFactory`, salt `keccak256("OwnedResolver", owner, version)`), because resolver roles apply across every name in a resolver; a separate instance limits each agent to its own records ("Limit a Writer to a Group of Names").
- Sepolia addresses come from `ensdomains/contracts-v2` `contracts/deployments/sepolia/*.json` (the docs table renders from a component). Do not hard-code the Universal Resolver: viem resolves through the canonical proxy when the chain is `sepolia`.
- Payment: Sepolia `MockUSDC` / `MockDAI` from the same deployment set; `mint(address,uint256)` is open to anyone (checked with `eth_call`). `getRegisterPrice("flexgrid", 1y, MockUSDC)` returned 8.000021 USDC, premium 0; `isAvailable("flexgrid")` was true.
- Gas needs Sepolia ETH in the ENS owner wallet (faucet, done by the user).

## ENSv2 on Sepolia: docs vs deployed contracts

Checked by simulating calls against Sepolia and reading `contracts/deployments/sepolia/*.json` in `ensdomains/contracts-v2`:

- **PermissionedResolver.** The docs show `initialize((address,uint256)[] grants, bytes[] calls)`, setters taking a DNS-encoded name, and `grantSetterRoles(bytes setter, address)`. The deployed implementation has:
  - `initialize(address admin, uint256 roleBitmap, bytes[] setters)`;
  - setters taking a namehash, e.g. `setText(bytes32 node, string, string)`, `setAddr(bytes32, address)`;
  - `authorizeTextRoles(bytes dnsName, string key, address account, bool grant)` for per-name, per-key write access instead of `grantSetterRoles`.

  With the docs' ABI, `deployProxy` reverts; with the deployment ABI it succeeds.
- **UserRegistry.** The docs show `initialize((address,uint256)[] grants)`; the deployed implementation has `initialize(address rootAccount, uint256 roleBitmap)`.
- **Unchanged.** The ETHRegistrar (`makeCommitment`, `commit`, `register`, `getRegisterPrice`), the registry calls (`register`, `unregister`, `getSubregistry`, `getResolver`, `getExpiry`, `getStatus`) and the Verifiable Factory match the docs.
- **Universal Resolver.** The docs say viem's canonical Universal Resolver (the same address on mainnet and Sepolia) resolves ENSv2 on Sepolia. On chain, its `findResolver` returns 0 for ENSv2 names, while `UniversalResolverV2` from the deployment files returns the right resolver. The app reads through the canonical one first and falls back to V2.
- **Public RPC lag.** With the load-balanced public RPC, a read straight after a receipt can come from a node a block behind: an expiry read as 0, and a gas estimate made against a proxy that had no code yet. The client now waits for the next block after each receipt.
- **ENSIP-25** needs an ERC-8004 registry entry, so it isn't used. **ENSIP-26** `agent-context` and `agent-endpoint[...]` are used.

## ENS web apps on Sepolia vs the ENSv2 contracts
- Names registered through the ENSv2 contracts listed in `ensdomains/contracts-v2` `contracts/deployments/sepolia/*.json` (ETHRegistry `0x67b728a7…4b43`) resolve on chain through `UniversalResolverV2`, but ENS's Sepolia web apps do not list them: `sepolia.app.ens.domains/flexgrid.eth` and the ENS Explorer (`sepolia.explorer.ens.domains`) both show `flexgrid.eth` as available to register, and its subnames as "doesn't exist". Not resolved; the dashboard links to the live ENS read (`/api/agents/<label>`) and to the ENS operator's Sepolia transactions instead.
