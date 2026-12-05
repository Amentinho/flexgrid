# Demo video plan (about 3½–4 minutes)

ETHGlobal wants 2–4 minutes in your own voice; the Hedera track allows up to 5. Aim for 3½. The lines under each scene are talking points: say them in your own words.

## Before you record

1. **Fleet complete:** all four load agents show "✓ active" on the dashboard. If one is pruned, click its **Readmit** button (or `npm run readmit -- workshop`).
2. **Give the workshop one failure first**, so a live prune is one bad round away. The rule is 2 failures in the last 3 awarded rounds, and readmit clears the history. Run rounds until the workshop card shows one red dot. Each round takes 1–2 minutes.
3. **Bloxchain scene (needed for the Bloxchain prize: one allowed and one rejected action on-chain):** leave one reward waiting for approval (don't click Approve before recording). The "Try to pay workshop" button only appears after the workshop is pruned.
4. **Tabs open** in this order: the live dashboard, HashScan topic `0.0.11731671`, HashScan token `0.0.11731669`, `sepolia.app.ens.domains/flexgrid.eth`, `sepolia.app.ens.domains/workshop.flexgrid.eth`.
5. **Screen recorder** at 1080p, browser zoom 110–125% so text is readable, notifications off.
6. The workshop fails about 4 rounds in 10 (simulated rush jobs). Record the round live; if it doesn't fail, keep recording rounds and cut to the one where it does. Video editing is allowed; say that the meter is simulated.

## Scenes

| Time | On screen | Say |
|---|---|---|
| 0:00–0:20 | Dashboard top: price chart with the highlighted hour | The problem: at peak hours electricity is expensive and dirty; some use can wait. FLEXGRID is a market where AI agents sell that flexibility to the grid. These are real Spanish prices from Red Eléctrica, today. |
| 0:20–0:45 | Agent cards | Four load agents (EV, heat pump, water heater, workshop) plus the grid agent. Each one is an ENS name on Sepolia, owned by the agent's own key. The market reads who may bid from ENS. |
| 0:45–1:00 | ENS app: `flexgrid.eth` → records, then `ev.flexgrid.eth` | The fleet record, the Hedera account, the mandate, and the status that the agent writes itself. |
| 1:00–1:50 | Click **Run a round**, the log streams | The grid agent picks the priciest hour and how much it will pay. Each agent checks what it can shed without breaking its owner's rules, bids, and guardrails in code clamp anything out of bounds. Cheapest set wins. Winners lock a bond themselves through the Hedera Agent Kit, which only allows a transfer to escrow. |
| 1:50–2:20 | Round details open: readings, verified / failed | The meter is **simulated**, so we can model real behaviour: the owner takes the car early, a shower forces a reheat. Verified delivery is paid in FLEX; a failure loses its bond. |
| 2:20–2:50 | Workshop fails → "pruned"; the ENS app for `workshop.flexgrid.eth` no longer resolves | Second failure in three rounds: the market revokes its ENS write access and unregisters its name. It's out of the fleet and won't be invited again. |
| 2:50–3:10 | HashScan: topic messages, then a token transfer | Every step is on Hedera's consensus service. The whole dashboard is rebuilt from this log; there's no database. Payments are HTS token transfers. |
| 3:10–3:25 | (optional) Approve a vault payout, or show **Readmit** | Large payouts wait for a human signature through a scheduled transaction. A pruned agent can be readmitted, with a fresh start. |
| 3:25–3:45 | (Bloxchain: required for that prize) **Governed payouts**: click **Approve** on a waiting reward, then **Try to pay workshop**, then open the reverted tx on Etherscan | The grid also rewards verified agents from a Bloxchain governed account on Sepolia. The agent can only ask; a human signature releases it. The allowlist is the ENS fleet, so the pruned workshop is refused by the contract itself. |
| 3:45–3:55 | Dashboard | Live data, agents that decide with guardrails, settlement only on verified delivery, identity with consequences. Thank you. |

## If something goes wrong while recording

- **Round takes long:** Sepolia sometimes lags. Cut the wait in editing.
- **"ENS update failed" in the log:** the round still settled on Hedera, and the HCS log has the outcome. Run another round.
- **No priced hour in the next 24 h:** the dashboard round uses `force`, so it plans from the recorded day and says so.
