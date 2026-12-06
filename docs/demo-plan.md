# Demo video: short version (about 2:30)

**Rule for every line:** say it while the thing happens on screen. Show, don't tell. ETHGlobal limits: 2 to 4 minutes, at least 720p, your voice, no music, never sped up (cutting waits is fine).

## Prep (not recorded, about 6 minutes)

1. Reload the dashboard (it also reloads itself after a new deployment).
2. All four agents show "✓ active". If the water heater is pruned, click **Readmit** on its card (about a minute).
3. Look at the last round's bids: the agents that bid in the current window are the ones that can win. The grid's window moves during the day, so check again if time has passed.
4. Tick the event of every agent that bid (usually **Long hot shower**; add **EV owner takes the car early** if the EV bid) and click **Run a round**. Each winner fails once (one red dot on its card). An event always makes its agent fail if it wins.
5. Check that **Governed payouts** has at least two rewards waiting with an **Approve** button, for an agent that is still on the allowlist. If the buttons are missing, reload the page.
6. Wait 3 minutes (one round every 3 minutes), scroll to the top, start recording.

## Recording

| Time | On screen | Say |
|---|---|---|
| 0:00–0:15 | Top of the dashboard, the price chart | Peak electricity is expensive and dirty, but some use can wait. FLEXGRID lets AI agents sell that wait to the grid, and they're only paid if they deliver. |
| 0:15–0:30 | Scroll slowly over the fleet cards | Four device agents, each with an ENS name and a Hedera account. The grid agent buys; they sell. |
| 0:30–0:50 | Governed payouts: click **Approve** on one reward of an agent with one failure (e.g. the water heater); cut the wait (about 30 s); "approved and paid" appears under the buttons | Rewards come from a Bloxchain governed account. The agent can only ask; a human approves. Paid. |
| 0:50–1:10 | Scroll up, tick the same events as in prep (**Long hot shower**, plus **EV owner takes the car early** if the EV has a failure), click **Run a round**; the bids appear (cut the wait) | Each agent asks Claude how much to offer, within its owner's rule. (Point at one reason, e.g. the EV sitting out because the car must charge for the morning.) |
| 1:10–1:40 | The log: escrow lines, the random-number draw, the shower, FAILED, PRUNED | The winner locks a bond in a Hedera smart contract. The meter is simulated, seeded by Hedera's random numbers. A long shower: it under-delivers, the contract keeps its bond. Second failure: the market deletes its ENS name. |
| 1:40–1:55 | Click the "ENS: unregistered" transaction in Transactions, live; back; the card shows the name struck through | Here's that deletion on Sepolia. |
| 1:55–2:10 | **Escrow contract** badge: HashScan calls; back | Every payment is a contract call on Hedera, and every step is logged to Hedera's consensus service. |
| 2:10–2:25 | Governed payouts: **Try to approve** on the pruned agent's remaining reward ("Refused" appears); if it has none left, **Try to pay <agent> (pruned)** ("Rejected on-chain" with the reverted tx) | Same agent, now pruned: the account refuses to pay it. |
| 2:25–2:35 | Back to the top | Agents that bid, deliver, and lose their name if they don't. That's FLEXGRID. |

If you stumble, pause 2 seconds and say the line again; the bad take gets cut.

---

# Demo video: long version (up to 4 minutes)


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

The water heater is the agent pruned on camera: it already has one failure, and "Long hot shower" always makes it fail. If the window has moved and another agent wins, use that agent and its event instead.

| Time | On screen | Say |
|---|---|---|
| 0:00–0:20 | Top of the dashboard: price chart with the highlighted hour, and "Grid agent's plan for the next round" | At peak hours electricity is expensive and dirty, but some use can wait. FLEXGRID is a market where AI agents **sell** that flexibility to the grid. These are real Spanish prices from Red Eléctrica. The grid agent picked the priciest hour ahead and what it will pay: kilowatts less for that hour, paid per kilowatt-hour actually saved. |
| 0:20–0:45 | Scroll to **Fleet · discovered from ENS** | The grid agent buys; four device agents sell (EV, heat pump, water heater, workshop). Each has an ENS name on Sepolia owned by its own key, and the market only invites agents listed in ENS. Each card: the owner's rule it may never break, its Hedera account, and the status it writes to its own ENS name. |
| 0:45–1:00 | Click **boiler.flexgrid.eth** on the water heater card, then one Etherscan link; go back | Read live from the ENSv2 contracts on Sepolia at this block: the registry, the agent's own resolver and its records. Every address opens on Etherscan. |
| 1:00–1:50 | Tick **Long hot shower**, click **Run a round**; cut the waiting | Each agent works out what it can pause without breaking its owner's rule; Claude decides the bid and explains why (read one reason aloud, e.g. the EV sitting out because the car must charge for the morning). Code checks every number. Cheapest bids win. The winner locks a bond in an escrow smart contract on Hedera through the Hedera Agent Kit. Every line is a real transaction, so a round takes a minute or two: I've cut the waiting out. |
| 1:50–2:20 | The log: PRNG line, the shower, FAILED | The meter is **simulated**: it plays the hour out instantly, with randomness from Hedera's random number generator drawn after bids were locked. A long shower emptied the tank, so it delivered only part of what it promised. The contract's rule: 90% delivered pays the agent; less, and the bond goes to the grid. |
| 2:20–2:50 | Log says PRUNED and "ENS: … unregistered (0x…)"; click that Sepolia tx in "Transactions, live"; the card shows the name struck through; click the name: its ENS page says **not registered** | Second failure in three rounds: the market removes its ENS name (here's the Sepolia transaction) and takes it off the payout allowlist. It won't be invited again. |
| 2:50–3:10 | **Escrow contract** badge at the top (HashScan calls), then the **HCS log** badge | The escrow is a smart contract on Hedera; here are its calls. Every step is also on Hedera's consensus service, and the dashboard is rebuilt from that log, with no database. |
| 3:10–3:40 | (Bloxchain: required for that prize) **Governed payouts**: point at the pruned agent's rewards, now marked **blocked: boiler pruned**; click **Approve** on an **ev** reward (an agent still on the allowlist), then **Try to pay boiler (pruned)**. Each result appears under the buttons after about 30 s (cut the wait); click its tx to open Etherscan | Agents that deliver also earn a reward from a Bloxchain governed account. The grid agent can only ask; my signature releases it. The allowlist is the ENS fleet: the pruned water heater's earlier rewards are now blocked, and a new payment to it is refused by the contract itself: here's the reverted transaction. |
| 3:40–3:55 | Top of the dashboard | Live grid data, AI agents with guardrails, payment only for verified delivery, and an identity with consequences. That's FLEXGRID. Thank you. |

**Keeping it under 4 minutes:** never speed the video up (ETHGlobal disqualifies sped-up videos); cut instead. A round takes 1–2 minutes live, so cut the waiting in editing (QuickTime: Edit → Trim, or record each scene as its own clip and join them in iMovie). If you are still over, shorten the 0:45 ENS page scene. Readmit (the button on a pruned card) is not needed on camera.

## If something goes wrong while recording

- **Round takes long:** Sepolia sometimes lags. Cut the wait in editing.
- **"ENS update failed" in the log:** the round still settled on Hedera, and the HCS log has the outcome. Run another round.
- **"Please wait N s" (open demo):** the site allows one round every 3 minutes for everyone. Wait, or run it locally with `npm run dev`.
- **No priced hour in the next 24 h:** the dashboard round uses `force`, so it plans from the recorded day and says so.
