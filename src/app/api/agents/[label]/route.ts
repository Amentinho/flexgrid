import { loadDashboard } from "@/lib/dashboard/load";

export const dynamic = "force-dynamic";

/**
 * Public JSON profile of one agent: what its ENS name publishes plus its record on the
 * HCS log (recent bids and deliveries). Not an A2A agent card: an A2A card must list a
 * working A2A endpoint, which this app does not serve.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ label: string }> }) {
  const { label } = await params;
  try {
    const view = await loadDashboard();
    const a = view.agents.find((x) => x.label === label);
    if (!a) return Response.json({ error: `unknown agent ${label}` }, { status: 404 });
    const name = a.ensName ?? label;
    const rounds = view.rounds
      .filter((r) => r.bids.some((b) => b.agent === name) || r.outcomes.some((o) => o.agent === name))
      .map((r) => {
        const bid = r.bids.find((b) => b.agent === name);
        const o = r.outcomes.find((x) => x.agent === name);
        return {
          round: r.round,
          at: r.at,
          need: r.need && { kW: r.need.kW, start: r.need.start, end: r.need.end, cap: r.need.cap },
          bid: bid && { kW: bid.kW, price: bid.price, decidedBy: bid.decidedBy, guardrails: bid.guardrails.map((g) => g.rule) },
          won: Boolean(o && o.kW > 0),
          delivery: o?.verify && { committedKWh: o.verify.committedKWh, deliveredKWh: o.verify.deliveredKWh, ok: o.verify.ok, cause: o.reading?.cause, source: "simulated-meter" },
          settled: o?.settle?.paid,
          penalty: o?.penalty?.bondForfeited,
        };
      });
    return Response.json(
      {
        name,
        title: a.title,
        owner: a.owner,
        active: !a.pruned && a.inEnsFleet,
        ens: { name: a.ensName, address: a.evmAddress, mandate: a.mandate, status: a.status, context: a.context },
        hedera: { network: view.config.network, account: a.hederaAccount, flexBalance: a.balance, auditTopic: view.config.topicId },
        deliveryHistory: a.history,
        recentRounds: rounds,
        note: "Device delivery is SIMULATED. FLEX is a Hedera testnet token with no real value.",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
