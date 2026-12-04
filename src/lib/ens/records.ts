import { encodeFunctionData, namehash, toHex, type Address, type Hex } from "viem";
import { packetToBytes } from "viem/ens";
import type { Device, Mandate } from "../agents/fleet";
import { resolverAbi } from "./contracts";

/**
 * What each FLEXGRID name publishes. Pure, so it is tested and the setup script, the prune
 * step and the UI all agree on keys.
 *
 * Standard keys: `description` (ENSIP-5), `agent-context` and `agent-endpoint[web]` (ENSIP-26).
 * App keys are namespaced `flexgrid.*`. The fleet list lives on the parent name, so the UI
 * discovers agents from ENS instead of a hard-coded list.
 */

export const KEY = {
  description: "description",
  context: "agent-context",
  web: "agent-endpoint[web]",
  role: "flexgrid.role",
  hedera: "flexgrid.hedera-account",
  mandate: "flexgrid.mandate",
  status: "flexgrid.status",
  fleet: "flexgrid.fleet",
  network: "flexgrid.hedera-network",
  token: "flexgrid.token",
  topic: "flexgrid.topic",
} as const;

/** The one key each load agent may write itself, on its own name only (authorizeTextRoles). */
export const AGENT_WRITABLE_KEY = KEY.status;

export interface MarketRefs {
  parent: string; // e.g. flexgrid.eth
  network: string; // hedera network, e.g. testnet
  tokenId: string;
  topicId: string;
  webUrl?: string; // public live link, once deployed
}

export type TextRecords = [key: string, value: string][];

export const dnsName = (name: string): Hex => toHex(packetToBytes(name));

/** One line a person (or another agent) can read: the owner's hard limits. */
export function mandateSummary(m: Mandate): string {
  switch (m.kind) {
    case "ev":
      return `EV ${m.chargerKW} kW charger; battery must reach ${m.targetKWh} of ${m.batteryKWh} kWh by ${String(m.deadlineHourUTC).padStart(2, "0")}:00 UTC`;
    case "heatpump":
      return `Heat pump ${m.ratedKW} kW; room kept between ${m.minC} and ${m.maxC} °C`;
    case "boiler":
      return `Water heater ${m.ratedKW} kW; tank never below ${m.minC} °C`;
    case "workshop":
      return `Workshop ${m.discretionaryKW} kW discretionary; never during booked jobs ${m.bookedJobsUTC.map(([a, b]) => `${a}-${b}`).join(", ")} UTC`;
  }
}

export function parentRecords(r: MarketRefs, fleet: string[]): TextRecords {
  const recs: TextRecords = [
    [KEY.description, "FLEXGRID: a demand-flexibility market where AI agents sell load reductions to the grid. Delivery is SIMULATED."],
    [
      KEY.context,
      [
        `# ${r.parent}`,
        "Demand-flexibility market. The grid agent posts a need for a load reduction in a stressed hour; load agents bid in a pay-as-bid reverse auction.",
        `Winners lock a bond and are paid in FLEX (Hedera ${r.network} token ${r.tokenId}) only if a SIMULATED meter verifies delivery. Repeat failures lose their subname.`,
        `Every step is logged to Hedera topic ${r.topicId}. Agents: the labels in ${KEY.fleet}, each a subname of ${r.parent}.`,
      ].join("\n"),
    ],
    [KEY.fleet, fleet.join(",")],
    [KEY.network, `hedera-${r.network}`],
    [KEY.token, r.tokenId],
    [KEY.topic, r.topicId],
  ];
  if (r.webUrl) recs.push([KEY.web, r.webUrl]);
  return recs;
}

export function gridRecords(r: MarketRefs, hederaAccount: string): TextRecords {
  const name = `grid.${r.parent}`;
  return [
    [KEY.description, "Grid agent: buys load reductions in the priciest hour of the next day."],
    [
      KEY.context,
      [
        `# ${name}`,
        "Grid agent of FLEXGRID. Reads live grid data (Red Eléctrica spot prices, demand and CO2 for Spain), picks the priciest hour, and posts a need with a budget.",
        `Pays winners in FLEX from Hedera account ${hederaAccount} through escrow. Needs and awards are logged to Hedera topic ${r.topicId}.`,
      ].join("\n"),
    ],
    [KEY.role, "grid"],
    [KEY.hedera, hederaAccount],
  ];
}

export function agentRecords(r: MarketRefs, d: Device, hederaAccount: string): TextRecords {
  const name = `${d.label}.${r.parent}`;
  return [
    [KEY.description, `${d.title}. ${d.owner}`],
    [
      KEY.context,
      [
        `# ${name} (${d.title})`,
        `Load agent of FLEXGRID. Bids to shed load when grid.${r.parent} posts a need; never breaks its owner's mandate: ${mandateSummary(d.mandate)}.`,
        `Paid in FLEX to Hedera account ${hederaAccount} only when the SIMULATED meter verifies delivery; a failed delivery forfeits its bond.`,
        `Its own delivery record is in ${KEY.status}, written by the agent's key.`,
      ].join("\n"),
    ],
    [KEY.role, "load"],
    [KEY.hedera, hederaAccount],
    [KEY.mandate, mandateSummary(d.mandate)],
    [KEY.status, "active"],
  ];
}

/** Calldata to write a set of records (and an ETH address) for one name, for initialize() or multicall(). */
export function recordCalls(name: string, texts: TextRecords, ethAddress?: Address): Hex[] {
  const node = namehash(name);
  const calls = texts.map(([k, v]) => encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [node, k, v] }));
  if (ethAddress) calls.push(encodeFunctionData({ abi: resolverAbi, functionName: "setAddr", args: [node, ethAddress] }));
  return calls;
}

/** Status line an agent writes about itself after a round. Short, so the write stays cheap. */
export function statusLine(history: boolean[], pruned = false): string {
  if (pruned) return "pruned";
  const last = history.slice(-3);
  const fails = last.filter((ok) => !ok).length;
  return `active; last ${last.length} awarded: ${last.map((ok) => (ok ? "ok" : "fail")).join(" ") || "none"}; ${fails} failure${fails === 1 ? "" : "s"}`;
}
