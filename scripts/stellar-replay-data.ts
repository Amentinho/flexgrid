/**
 * Records one real day of the Spanish grid from Red Eléctrica's REData API for the Stellar replay:
 *   npm run stellar:replay-data -- <yyyy-mm-dd>
 * The file keeps times of day only (no dates), like the repo's other recordings.
 */
import { writeFileSync } from "node:fs";
import { parseReeDailyIntensity, parseReePrices } from "../src/lib/data/ree";

const day = process.argv[2];
if (!/^\d{4}-\d{2}-\d{2}$/.test(day ?? "")) throw new Error("give the day as yyyy-mm-dd");

type Series = Parameters<typeof parseReePrices>[0];
const get = async (path: string, trunc: "hour" | "day") => {
  const res = await fetch(`https://apidatos.ree.es/en/datos/${path}?start_date=${day}T00:00&end_date=${day}T23:59&time_trunc=${trunc}`, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`ree ${res.status} ${path}`);
  return (await res.json()) as Series;
};

const [prices, demand, emissions, generation] = await Promise.all([
  get("mercados/precios-mercados-tiempo-real", "hour"),
  get("demanda/demanda-tiempo-real", "hour"),
  get("generacion/no-renovables-detalle-emisiones-CO2", "day"),
  get("generacion/estructura-generacion", "day"),
]);
const points = parseReePrices(prices);
/** REE's local offset for that day, e.g. "+01:00". */
const offset = demand.included![0].attributes.values[0].datetime.slice(-6);
const midnight = new Date(`${day}T00:00:00${offset}`);
const minute = (d: Date) => Math.round((d.getTime() - midnight.getTime()) / 60_000);
const series = (title: string) => demand.included?.find((i) => i.attributes.title === title)?.attributes.values ?? [];
const forecast = series("Forecasted")
  .map((v) => ({ min: minute(new Date(v.datetime)), mw: v.value }))
  .filter((p) => p.min >= 0 && p.min < 1440 && p.min % 15 === 0)
  .sort((a, b) => a.min - b.min);
const real = series("Real")
  .map((v) => ({ min: minute(new Date(v.datetime)), mw: v.value }))
  .filter((p) => p.min >= 0 && p.min < 1440)
  .sort((a, b) => a.min - b.min);
if (!forecast.length || !real.length) throw new Error("no demand for that day");

const out = {
  note: "One real day on the Spanish peninsular grid from Red Electrica REData (apidatos.ree.es): day-ahead spot price (15 min, EUR/MWh), demand forecast and real demand (MW), daily CO2 intensity. Times are minutes from local midnight. Outdoor temperature is an assumption, not part of the recording.",
  utcOffsetMin: Number(offset.slice(0, 3)) * 60,
  demand: real.filter((p) => p.min % 60 === 0),
  carbonGPerKWh: parseReeDailyIntensity(emissions, generation),
  outdoorC: 14,
  prices: points.map((p) => ({ min: minute(p.start), eurPerMWh: p.eurPerMWh })).filter((p) => p.min >= 0 && p.min < 1440),
  forecast,
};
writeFileSync("data/fixtures/stellar-replay-day.json", JSON.stringify(out, null, 1) + "\n");
console.log(`${out.prices.length} prices, ${forecast.length} demand points, CO2 ${out.carbonGPerKWh} g/kWh, UTC offset ${out.utcOffsetMin} min`);
