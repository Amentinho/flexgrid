# Demo video plan (about 3½ minutes)

**Hard rules (ETHGlobal): 2 to 4 minutes, or it is rejected automatically; at least 720p; your voice; no music.** Aim for 3½ minutes so there is margin, and check the length of the exported file before uploading. The lines under each scene are talking points: say them in your own words.

## Before you record

1. **Fleet complete:** all four load agents show "✓ active" on the dashboard. If one is pruned, click its **Readmit** button (or `npm run readmit -- workshop`).
2. **Give the EV one failure first**, so a live prune is one bad round away. The rule is 2 failures in the last 3 awarded rounds, and readmit clears the history. Tick **EV owner takes the car early** and run one round: the EV usually wins (cheap and large) and then fails. Its card shows one red dot. Each round takes 1–2 minutes. The open demo allows one round every 3 minutes.
3. **Bloxchain scene (needed for the Bloxchain prize: one allowed and one rejected action on-chain):** leave one reward waiting for approval (don't click Approve before recording). "Try to pay an address outside the fleet" is always there; a "Try to pay <agent> (pruned)" button appears once an agent is pruned.
4. **Tabs open** in this order: the live dashboard, HashScan topic `0.0.11731671`, HashScan contract `0.0.11748407`, `sepolia.app.ens.domains/flexgrid.eth`, `sepolia.app.ens.domains/ev.flexgrid.eth`.
5. **Screen recorder** at 1080p (QuickTime: File → New Screen Recording, microphone on; or Cmd+Shift+5 → Options → your microphone), browser zoom 110–125% so text is readable, notifications off.
6. If the EV doesn't win the recorded round, the event has no effect (the log says so). Run another round and cut to it. Video editing is allowed; say that the meter is simulated.

## Scenes

| Time | On screen | Say |
|---|---|---|
| 0:00–0:20 | Dashboard top: price chart with the highlighted hour | The problem: at peak hours electricity is expensive and dirty; some use can wait. FLEXGRID is a market where AI agents sell that flexibility to the grid. These are real Spanish prices from Red Eléctrica, today. |
| 0:20–0:45 | Agent cards | Four load agents (EV, heat pump, water heater, workshop) plus the grid agent. Each one is an ENS name on Sepolia, owned by the agent's own key. The market reads who may bid from ENS. |
| 0:45–1:00 | ENS app: `flexgrid.eth` → records, then `ev.flexgrid.eth` | The fleet record, the Hedera account, the mandate, and the status that the agent writes itself. |
| 1:00–1:50 | Tick **EV owner takes the car early**, click **Run a round**; the log and the **Transactions, live** list stream | The grid agent picks the priciest hour and how much it will pay. Each agent checks what it can shed without breaking its owner's rules, bids, and guardrails in code clamp anything out of bounds. Cheapest set wins. Winners authorise the escrow smart contract to take their bond, through the Hedera Agent Kit, whose policy only allows that contract. The contract pulls the bond and the grid's payment. Every line has a transaction link. |
| 1:50–2:20 | Round details: PRNG line, readings, verified / failed | The meter is **simulated**; its randomness comes from Hedera's random number generator, drawn after bids are locked. I just made the EV owner leave early. The contract applies the rule itself: 90% delivered pays the agent, less forfeits the bond to the grid. |
| 2:20–2:50 | EV fails → "pruned"; the ENS app for `ev.flexgrid.eth` no longer resolves | Second failure in three rounds: the market revokes its ENS write access and unregisters its name. It's out of the fleet and won't be invited again. |
| 2:50–3:10 | HashScan: the contract's calls, then topic messages | The escrow is a smart contract on Hedera: here are its open and settle calls. Every step is also on Hedera's consensus service; the whole dashboard is rebuilt from that log, with no database. |
| 3:10–3:25 | (optional) Approve a waiting payout, or show **Readmit** | Large payouts wait in the contract until the approver signs. A pruned agent can be readmitted, with a fresh start. |
| 3:25–3:45 | (Bloxchain: required for that prize) **Governed payouts**: click **Approve** on a waiting reward, then **Try to pay workshop**, then open the reverted tx on Etherscan | The grid also rewards verified agents from a Bloxchain governed account on Sepolia. The agent can only ask; a human signature releases it. The allowlist is the ENS fleet, so the pruned EV is refused by the contract itself. |
| 3:45–3:55 | Dashboard | Live data, agents that decide with guardrails, settlement only on verified delivery, identity with consequences. Thank you. |

**Keeping it under 4 minutes:** a round takes 1–2 minutes live, so cut the waiting in editing (QuickTime: Edit → Trim, or record each scene as its own clip and join them in iMovie). If you are still over, drop the optional 3:10–3:25 scene. When the bids appear, read one of Claude's explanations aloud (for example why the heat pump declined): it shows the agent reasoning.

## If something goes wrong while recording

- **Round takes long:** Sepolia sometimes lags. Cut the wait in editing.
- **"ENS update failed" in the log:** the round still settled on Hedera, and the HCS log has the outcome. Run another round.
- **"Please wait N s" (open demo):** the site allows one round every 3 minutes for everyone. Wait, or run it locally with `npm run dev`.
- **No priced hour in the next 24 h:** the dashboard round uses `force`, so it plans from the recorded day and says so.
