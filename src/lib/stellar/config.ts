/**
 * STELLAR (testnet). Settings for the Stellar version of the market. Nothing here is shared with the Hedera
 * code: it has its own keys, contract and token. Meter readings are SIMULATED.
 */

export const PASSPHRASE = "Test SDF Network ; September 2015";
export const RPC_URL = "https://soroban-testnet.stellar.org";
/** Circle's testnet EURC (Stellar Asset Contract). */
export const EURC_TOKEN = "CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ";

/** Smart Account Kit's testnet deployments (stellar-accounts v0.8.0). Public values, used by the browser too. */
export const ACCOUNT_WASM_HASH = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
export const WEBAUTHN_VERIFIER = "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";

/** Fleet devices a household can own. The workshop is a business and keeps its own account. */
export const HOME_DEVICES = ["ev", "heatpump", "boiler"] as const;
export type HomeDevice = (typeof HOME_DEVICES)[number];
export const isHomeDevice = (x: unknown): x is HomeDevice => (HOME_DEVICES as readonly unknown[]).includes(x);

export interface StellarConfig {
  rpcUrl: string;
  contractId: string;
  tokenId: string;
  tokenCode: string;
  operatorKey: string;
  verifierKey: string;
  /** Pays the network fee when a household wallet is created. */
  sponsorKey: string;
  /** Every SIMULATED meter's key is derived from this: the demo server holds them all. */
  meterSecret: string;
  /** Payout account of each fleet device that no household wallet is playing in a round. */
  agents: Record<string, string>;
  /** Most one round may deposit, in token smallest units. */
  maxRoundUnits: bigint;
  cooldownS: number;
  roundsPerDay: number;
}

export const UNITS = 10_000_000n; // 7 decimals

export function loadStellarConfig(env: NodeJS.ProcessEnv = process.env): StellarConfig {
  const need = (k: string) => {
    const v = env[k];
    if (!v) throw new Error(`Stellar is not set up: ${k} is missing (run npm run stellar:setup)`);
    return v;
  };
  const num = (k: string, d: number) => {
    const v = Number(env[k] || NaN);
    return Number.isFinite(v) && v >= 0 ? v : d;
  };
  return {
    rpcUrl: env.STELLAR_RPC_URL || RPC_URL,
    contractId: need("STELLAR_CONTRACT_ID"),
    tokenId: env.STELLAR_TOKEN_ID || EURC_TOKEN,
    tokenCode: env.STELLAR_TOKEN_CODE || "EURC",
    operatorKey: need("STELLAR_OPERATOR_KEY"),
    verifierKey: need("STELLAR_VERIFIER_KEY"),
    sponsorKey: need("STELLAR_SPONSOR_KEY"),
    meterSecret: need("STELLAR_METER_SECRET"),
    agents: {
      ev: need("STELLAR_AGENT_EV"),
      heatpump: need("STELLAR_AGENT_HEATPUMP"),
      boiler: need("STELLAR_AGENT_BOILER"),
      workshop: need("STELLAR_AGENT_WORKSHOP"),
    },
    maxRoundUnits: BigInt(Math.round(num("STELLAR_MAX_ROUND", 3) * 100)) * (UNITS / 100n),
    cooldownS: num("STELLAR_ROUND_COOLDOWN_S", 120),
    roundsPerDay: num("STELLAR_ROUNDS_PER_DAY", 30),
  };
}
