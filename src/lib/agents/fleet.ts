/**
 * The flexible-load fleet: each device, its owner's mandate (hard limits the agent must
 * never break) and its private economics. Mandates are published (summarised) in ENS;
 * costs stay private to each agent.
 *
 * All energy in kWh, power in kW, money in FLEX per kWh shifted. FLEX is a test token valued
 * notionally at €1 (no real value), so costs are in €/kWh: what the owner gives up
 * (comfort, convenience, a later job) is worth a few cents per kWh.
 * Mandate hours are UTC; Barcelona is UTC+1 in winter, UTC+2 in summer.
 */

export interface EvMandate {
  kind: "ev";
  chargerKW: number;
  batteryKWh: number;
  socKWh: number; // energy in the battery now
  targetKWh: number; // owner wants at least this...
  deadlineHourUTC: number; // ...by this hour (next occurrence)
}

export interface HeatPumpMandate {
  kind: "heatpump";
  ratedKW: number;
  indoorC: number; // current indoor temperature
  minC: number; // owner's comfort floor
  maxC: number; // owner's comfort ceiling
  lossPerHourPerDeltaC: number; // fraction of the indoor-outdoor gap lost per hour with no heating
}

export interface BoilerMandate {
  kind: "boiler";
  ratedKW: number;
  tankC: number;
  minC: number; // must stay hot enough for the next draw
  lossCPerHour: number; // standby loss with the element off
}

export interface WorkshopMandate {
  kind: "workshop";
  discretionaryKW: number; // machines that can wait
  bookedJobsUTC: [number, number][]; // [startHour, endHour) when nothing may be shifted
}

export type Mandate = EvMandate | HeatPumpMandate | BoilerMandate | WorkshopMandate;

export interface Economics {
  /** Private cost of shifting one kWh, in FLEX, before any urgency premium. */
  baseCostPerKWh: number;
  /** Owner's cap on the bond the agent may lock per round, in FLEX. */
  maxBond: number;
}

export interface Device {
  label: string; // ENS label, e.g. "ev" -> ev.<parent>.eth
  title: string;
  owner: string; // plain-language owner description, published in ENS
  mandate: Mandate;
  economics: Economics;
}

export const FLEET: Device[] = [
  {
    label: "ev",
    title: "EV charger",
    owner: "Commuter household. Car must be charged for the morning drive.",
    mandate: { kind: "ev", chargerKW: 11, batteryKWh: 64, socKWh: 22, targetKWh: 52, deadlineHourUTC: 7 },
    economics: { baseCostPerKWh: 0.03, maxBond: 1 },
  },
  {
    label: "heatpump",
    title: "Heat pump",
    owner: "Family home. Living room must stay between 19 and 23 °C.",
    mandate: { kind: "heatpump", ratedKW: 5, indoorC: 21.5, minC: 19, maxC: 23, lossPerHourPerDeltaC: 0.08 },
    economics: { baseCostPerKWh: 0.06, maxBond: 1 },
  },
  {
    label: "boiler",
    title: "Water heater",
    owner: "Flat with a 200 L tank. Water must stay at 50 °C or more for showers.",
    mandate: { kind: "boiler", ratedKW: 3, tankC: 60, minC: 50, lossCPerHour: 1.5 },
    economics: { baseCostPerKWh: 0.02, maxBond: 0.5 },
  },
  {
    label: "workshop",
    title: "Small workshop",
    owner: "Carpentry workshop. Booked jobs can't be interrupted; other machining can wait.",
    mandate: { kind: "workshop", discretionaryKW: 12, bookedJobsUTC: [[8, 12], [13, 16]] },
    economics: { baseCostPerKWh: 0.05, maxBond: 1.5 },
  },
];

export function device(label: string): Device {
  const d = FLEET.find((x) => x.label === label);
  if (!d) throw new Error(`unknown device ${label}`);
  return d;
}
