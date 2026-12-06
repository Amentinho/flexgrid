# Demo video plan (about 3½ minutes)

**Hard rules (ETHGlobal): 2 to 4 minutes, or it is rejected automatically; at least 720p; your voice; no music.** Aim for 3½ minutes so there is margin, and check the length of the exported file before uploading. The lines under each scene are talking points: say them in your own words.

## Before you record

1. **Fleet complete:** all four load agents show "✓ active" on the dashboard. If one is pruned, click its **Readmit** button (or `npm run readmit -- workshop`).
2. **Pick the agent to prune: the one that actually wins in the current window.** The grid picks the priciest hour ahead, so the window moves during the day. When the window is after the EV's charging deadline (for example a morning hour), the EV correctly bids 0 kW and can't fail. Look at the last round's bids: use an agent that bid. The **water heater** bids in almost every window; its event is **Long hot shower**, which always cuts delivery below 90%.
   Give that agent one failure first, so a live prune is one bad round away (the rule is 2 failures in the last 3 awarded rounds; readmit clears the history): tick its event and run one round. Its card shows one red dot. Each round takes 1–2 minutes; the open demo allows one round every 3 minutes.
3. **Bloxchain scene (needed for the Bloxchain prize: one allowed and one rejected action on-chain):** leave one reward waiting for approval (don't click Approve before recording). "Try to pay an address outside the fleet" is always there; a "Try to pay <agent> (pruned)" button appears once an agent is pruned.
4. **Tabs open:** the live dashboard https://flexgrid-ashy.vercel.app. Don't use the ENS web app (sepolia.app.ens.domains): it doesn't list names on the current ENSv2 contracts and shows them as "doesn't exist". Instead, click a name on the dashboard: it opens `/ens/<name>`, a live read from Sepolia with the block number and Etherscan links. HashScan opens from the badges at the top of the dashboard.
   Large FLEX payouts (over 1 FLEX) also wait in the contract for an approver, but rounds now pay under 1 FLEX, so that step won't appear on camera; the human-approval scene is the Bloxchain one.
5. **Screen recorder** at 1080p (QuickTime: File → New Screen Recording, microphone on; or Cmd+Shift+5 → Options → your microphone), browser zoom 110–125% so text is readable, notifications off.
6. If the EV doesn't win the recorded round, the event has no effect (the log says so). Run another round and cut to it. Video editing is allowed; say that the meter is simulated.

## Scenes

| Time | On screen | Say |
|---|---|---|
| 0:00–0:20 | Top of the dashboard: price chart with the highlighted hour, and the line "Grid agent's plan for the next round" | The problem: at peak hours electricity is expensive and dirty; some use can wait. FLEXGRID is a market where AI agents sell that flexibility to the grid. These are today's real Spanish prices from Red Eléctrica. The grid agent has already picked the priciest hour ahead and how much it will pay. |
| 0:20–0:45 | Scroll to **Fleet · discovered from ENS**: the four device cards | Four device agents (EV, heat pump, water heater, workshop) sell; the grid agent buys. Each one has an ENS name on Sepolia owned by its own key. The market only invites agents listed in ENS. On each card: the owner's rule it may never break, its Hedera account, and the status it writes to its own ENS name. |
| 0:45–1:00 | (optional, cut if over time) Click the EV's name on its card: its live ENS page opens; click one Etherscan link | Read live from the ENSv2 contracts on Sepolia at this block: the registry, the agent's own resolver, its Hedera account, its mandate and the `flexgrid.status` record it writes itself. Every address opens on Etherscan. |
| 1:00–1:50 | Tick the chosen agent's event (e.g. **Long hot shower**), click **Run a round**; cut the waiting in editing | Each agent checks what it can shed without breaking its owner's rule, and Claude decides the bid and explains why (read one reason aloud, e.g. the heat pump declining). Code clamps anything out of bounds. Cheapest set wins. The winner authorises the escrow smart contract to take its bond through the Hedera Agent Kit, and the contract pulls the bond and the grid's payment. Every line is a confirmed transaction, which is why a round takes a minute or two: I've cut the waiting out. |
| 1:50–2:20 | The log: PRNG line, visitor event, FAILED, penalty | Delivery would happen in that evening hour; the meter is **simulated**, so it plays the hour out instantly. Its randomness comes from Hedera's random number generator, drawn after bids are locked. I triggered the owner event (e.g. a long shower emptied the tank), so it delivered only part of what it promised. The contract applies its own rule: 90% delivered pays the agent, less forfeits the bond to the grid. |
| 2:20–2:50 | Log says PRUNED and "ENS: … unregistered (0x…)"; click that Sepolia tx in "Transactions, live"; the card shows the name struck through, "(unregistered)"; click the name: its ENS page says **not registered** | Second failure in three rounds: the market unregisters its ENS name and removes it from the payout allowlist. It's out of the fleet and won't be invited again. |
| 2:50–3:10 | Click the **Escrow contract** badge at the top → HashScan shows its open/settle calls; then the **HCS log** badge | The escrow is a smart contract on Hedera: here are its calls. Every step is also on Hedera's consensus service; the whole dashboard is rebuilt from that log, with no database. |
| 3:10–3:25 | (optional) **Readmit** button on the pruned EV's card | A pruned agent can be readmitted by the operator, with a fresh start. (Click it after the Bloxchain scene, or skip on camera.) |
| 3:25–3:45 | (Bloxchain: required for that prize) **Governed payouts** section: click **Approve** on a reward in "Waiting for approval", then **Try to pay <agent> (pruned)**; each result appears under the buttons after about 30 s (Approve: "approved and paid" with a tx; the try: "Rejected on-chain" with the reverted tx); click the tx to open Etherscan | Verified agents also earn a reward from a Bloxchain governed account on Sepolia. The grid agent can only ask; my signature releases it. The allowlist is the ENS fleet, so the pruned agent is refused by the contract itself. |
| 3:45–3:55 | Dashboard | Live data, agents that decide with guardrails, settlement only on verified delivery, identity with consequences. Thank you. |

**Keeping it under 4 minutes:** never speed the video up (ETHGlobal disqualifies sped-up videos); cut instead. A round takes 1–2 minutes live, so cut the waiting in editing (QuickTime: Edit → Trim, or record each scene as its own clip and join them in iMovie). If you are still over, drop the optional 3:10–3:25 scene. When the bids appear, read one of Claude's explanations aloud (for example why the heat pump declined): it shows the agent reasoning.

## If something goes wrong while recording

- **Round takes long:** Sepolia sometimes lags. Cut the wait in editing.
- **"ENS update failed" in the log:** the round still settled on Hedera, and the HCS log has the outcome. Run another round.
- **"Please wait N s" (open demo):** the site allows one round every 3 minutes for everyone. Wait, or run it locally with `npm run dev`.
- **No priced hour in the next 24 h:** the dashboard round uses `force`, so it plans from the recorded day and says so.
