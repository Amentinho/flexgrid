import { createPublicClient, http, type PublicClient } from "viem";
import { sepolia } from "viem/chains";
import { evmAddressOf, readFleet, type FleetEntry } from "../ens/chain";
import { readTopicEvents } from "../hcs/mirror";
import { mirrorBaseUrl } from "../hedera/config";
import { flexBalance } from "../hedera/balances";
import { fromUnits } from "../hedera/escrow";
import { getSpainGrid, describeSpain, type SpainGrid } from "../data/ree";
import { planNeedSpain } from "../agents/grid";
import { marketState } from "../market/state";
import { FLEET } from "../agents/fleet";
import { GuardController } from "@bloxchain/sdk";
import { formatEther, getAddress, type Address } from "viem";
import { REWARD_SELECTOR } from "../blox/governed";
import { buildRounds, marketTotals, type RoundView } from "./view";

/**
 * Everything the dashboard reads, from public sources only: the HCS log (mirror node),
 * balances (mirror node), the fleet and its records (ENS on Sepolia) and live grid data (REE).
 * Needs ids, never keys, so the public deployment can run without signing material.
 */

export interface PublicConfig {
  network: string;
  topicId: string;
  tokenId: string;
  grid: string;
  escrow: string;
  /** The FlexEscrow smart contract (0.0.x) when rounds settle through it. */
  escrowContract?: string;
  /** Sepolia address that owns flexgrid.eth and sends every ENS write (public; derived, never the key). */
  ensOperator?: string;
  vault?: string;
  ensParent?: string;
  sepoliaRpc?: string;
  /** Phase 2: the grid's governed payout account on Sepolia (an address, public). */
  bloxAccount?: string;
  /** Configured agents (label -> Hedera account), used only if ENS is unreachable. */
  agents: Record<string, string>;
  adminEnabled: boolean;
  /** Open demo: anyone may run rounds and approvals, within the limits in `public.ts`. */
  publicDemo: boolean;
}

export function publicConfig(env: NodeJS.ProcessEnv = process.env): PublicConfig {
  const need = (k: string) => {
    const v = env[k];
    if (!v) throw new Error(`${k} is not set`);
    return v;
  };
  let agents: Record<string, string> = {};
  try {
    agents = Object.fromEntries(Object.entries(JSON.parse(env.AGENT_KEYS_JSON ?? "{}") as Record<string, { accountId: string }>).map(([l, a]) => [l, a.accountId]));
  } catch {
    agents = {};
  }
  return {
    network: env.HEDERA_NETWORK || "testnet",
    topicId: need("HCS_TOPIC_ID"),
    tokenId: need("FLEX_TOKEN_ID"),
    grid: need("GRID_ACCOUNT_ID"),
    escrow: need("ESCROW_ACCOUNT_ID"),
    escrowContract: env.ESCROW_CONTRACT_ID || undefined,
    ensOperator: (() => {
      try {
        return env.ENS_OWNER_KEY ? evmAddressOf(env.ENS_OWNER_KEY) : undefined;
      } catch {
        return undefined;
      }
    })(),
    vault: env.VAULT_ACCOUNT_ID || undefined,
    ensParent: env.ENS_DISABLED === "1" ? undefined : env.ENS_PARENT_NAME || undefined,
    sepoliaRpc: env.SEPOLIA_RPC_URL || undefined,
    bloxAccount: env.BLOX_DISABLED === "1" ? undefined : env.BLOX_ACCOUNT || undefined,
    agents,
    adminEnabled: Boolean(env.ADMIN_TOKEN),
    publicDemo: env.PUBLIC_DEMO === "on",
  };
}

export interface DashboardAgent {
  label: string;
  ensName?: string;
  title: string;
  owner: string;
  hederaAccount?: string;
  evmAddress?: string | null;
  mandate?: string | null;
  status?: string | null;
  context?: string | null;
  balance?: string;
  history: boolean[];
  pruned: boolean;
  inEnsFleet: boolean;
}

export interface Dashboard {
  generatedAt: string;
  config: Omit<PublicConfig, "agents" | "sepoliaRpc">;
  ens: { parent?: string; reachable: boolean; fleet: string[] };
  grid: { summary: string; sources: Record<string, string>; prices: { t: string; eur: number }[]; plan: null | { start: string; end: string; kW: number; pricePerKWh: number; why: string } } | null;
  agents: DashboardAgent[];
  accounts: { label: string; account: string; balance?: string }[];
  totals: ReturnType<typeof marketTotals>;
  pendingApprovals: { agent: string; schedule?: string; contract?: string; amount: string; release?: string; round: string }[];
  governed: GovernedView | null;
  rounds: RoundView[];
}

export interface GovernedView {
  account: string;
  owner?: string;
  recovery?: string;
  balanceEth?: string;
  timeLockDays?: number;
  /** Labels of the agents the account may pay (its on-chain allowlist), or null if it couldn't be read. */
  allowlist: string[] | null;
  pending: { agent: string; wei: string; bloxTx: string; round: string; tx?: string }[];
  recent: { agent: string; state: string; wei: string; round: string; tx?: string; reason?: string; bloxTx?: string }[];
}

/** Reads the governed account: public views, and the allowlist read as the owner (reads are role-gated). */
async function loadGoverned(pub: PublicClient, account: string, fleet: FleetEntry[] | null, events: ReturnType<typeof marketState>, log: { event: import("../hcs/events").FlexEvent }[]): Promise<GovernedView> {
  const acct = getAddress(account) as Address;
  const byAddress = new Map((fleet ?? []).filter((f) => f.address).map((f) => [f.address!.toLowerCase(), f.label]));
  const view: GovernedView = {
    account: acct,
    allowlist: null,
    pending: events.pendingRewards.filter((r) => r.account.toLowerCase() === acct.toLowerCase()).map((r) => ({ agent: r.agent, wei: r.wei, bloxTx: r.bloxTx!, round: r.round, tx: r.tx })),
    recent: log
      .map((l) => l.event)
      .filter((e): e is Extract<typeof e, { t: "reward" }> => e.t === "reward")
      .slice(-8)
      .reverse()
      .map((e) => ({ agent: e.agent, state: e.state, wei: e.wei, round: e.round, tx: e.tx, reason: e.reason, bloxTx: e.bloxTx })),
  };
  try {
    const reader = new GuardController(pub, undefined, acct, sepolia);
    const [owner, recovery, lock, bal] = await Promise.all([reader.owner(), reader.getRecovery(), reader.getTimeLockPeriodSec(), pub.getBalance({ address: acct })]);
    Object.assign(view, { owner, recovery, timeLockDays: Number(lock) / 86_400, balanceEth: formatEther(bal) });
    const targets = await new GuardController(pub, undefined, acct, sepolia, owner).getFunctionWhitelistTargets(REWARD_SELECTOR);
    view.allowlist = targets.map((t) => byAddress.get(t.toLowerCase()) ?? t);
  } catch {
    // leave what could be read
  }
  return view;
}

const ensClient = (rpc?: string) => createPublicClient({ chain: sepolia, transport: http(rpc) }) as PublicClient;

async function balanceOf(mirror: string, token: string, account?: string) {
  if (!account) return undefined;
  return flexBalance(mirror, token, account).then(fromUnits, () => undefined);
}

export async function loadDashboard(cfg = publicConfig(), now = new Date()): Promise<Dashboard> {
  const mirror = mirrorBaseUrl(cfg.network);
  const [log, fleet, grid] = await Promise.all([
    readTopicEvents(mirror, cfg.topicId),
    cfg.ensParent ? readFleet(ensClient(cfg.sepoliaRpc), cfg.ensParent).catch(() => null) : Promise.resolve(null),
    getSpainGrid({ now }).catch(() => null as SpainGrid | null),
  ]);
  const events = log.map((l) => l.event);
  const state = marketState(events);
  const ensOf = (label: string) => (cfg.ensParent ? `${label}.${cfg.ensParent}` : label);
  const byLabel = new Map<string, FleetEntry>((fleet ?? []).map((f) => [f.label, f]));

  const agents: DashboardAgent[] = await Promise.all(
    FLEET.map(async (d) => {
      const f = byLabel.get(d.label);
      const hederaAccount = f?.hederaAccount ?? cfg.agents[d.label];
      const name = ensOf(d.label);
      return {
        label: d.label,
        ensName: cfg.ensParent ? name : undefined,
        title: d.title,
        owner: d.owner,
        hederaAccount,
        evmAddress: f?.address,
        mandate: f?.mandate,
        status: f?.status,
        context: f?.context,
        balance: await balanceOf(mirror, cfg.tokenId, hederaAccount),
        history: state.histories[name] ?? [],
        pruned: state.pruned.has(name),
        inEnsFleet: Boolean(f),
      };
    }),
  );

  const accounts = await Promise.all(
    [
      { label: "grid", account: byLabel.get("grid")?.hederaAccount ?? cfg.grid },
      { label: "escrow", account: cfg.escrow },
      ...(cfg.vault ? [{ label: "vault (2-of-2)", account: cfg.vault }] : []),
    ].map(async (a) => ({ ...a, balance: await balanceOf(mirror, cfg.tokenId, a.account) })),
  );

  let gridView: Dashboard["grid"] = null;
  if (grid) {
    const plan = planNeedSpain(grid, now);
    gridView = {
      summary: describeSpain(grid),
      sources: { prices: grid.prices.source, demand: grid.demand.source, forecast: grid.forecast.source, carbon: grid.carbon.source },
      prices: grid.prices.points
        .filter((p) => p.start.getTime() >= now.getTime() - 3 * 3_600_000 && p.start.getTime() < now.getTime() + 24 * 3_600_000)
        .map((p) => ({ t: p.start.toISOString(), eur: p.eurPerMWh })),
      plan: plan && { start: plan.window.start.toISOString(), end: plan.window.end.toISOString(), kW: plan.kW, pricePerKWh: plan.pricePerKWh, why: plan.why },
    };
  }

  const governed = cfg.bloxAccount ? await loadGoverned(ensClient(cfg.sepoliaRpc), cfg.bloxAccount, fleet, state, log).catch(() => null) : null;
  const { adminEnabled, publicDemo, network, topicId, tokenId, grid: gridAcct, escrow, escrowContract, ensOperator, vault, ensParent } = cfg;
  return {
    generatedAt: now.toISOString(),
    config: { adminEnabled, publicDemo, network, topicId, tokenId, grid: gridAcct, escrow, escrowContract, ensOperator, vault, ensParent },
    ens: { parent: cfg.ensParent, reachable: fleet !== null, fleet: (fleet ?? []).map((f) => f.label) },
    grid: gridView,
    agents,
    accounts,
    totals: marketTotals(log),
    pendingApprovals: state.pendingApprovals.map((a) => ({ agent: a.agent, schedule: a.schedule, contract: a.contract, amount: a.amount, release: a.release, round: a.round })),
    governed,
    rounds: buildRounds(log),
  };
}
