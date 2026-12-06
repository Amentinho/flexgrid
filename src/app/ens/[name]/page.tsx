import Link from "next/link";
import { createPublicClient, http, type PublicClient } from "viem";
import { sepolia } from "viem/chains";
import { evmAddressOf } from "@/lib/ens/chain";
import { readEnsProof, type EnsProof } from "@/lib/ens/proof";

export const dynamic = "force-dynamic";

const eth = (a: string) => `https://sepolia.etherscan.io/address/${a}`;
const short = (a: string) => `${a.slice(0, 8)}…${a.slice(-6)}`;

function Addr({ a, label }: { a: string | null; label?: string }) {
  if (!a) return <span className="muted">none</span>;
  return (
    <a className="mono" href={eth(a)} target="_blank" rel="noreferrer">
      {label ? `${label} ` : ""}
      {short(a)}
    </a>
  );
}

/**
 * A live ENS read of one name, straight from the ENSv2 contracts on Sepolia, with every contract linked on
 * Etherscan. ENS's own Sepolia web apps don't list names on these contracts yet, so this is the way to see them.
 */
export default async function EnsPage({ params }: { params: Promise<{ name: string }> }) {
  const { name: raw } = await params;
  const name = decodeURIComponent(raw).toLowerCase();
  const pub = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL || undefined) }) as PublicClient;
  let p: EnsProof | null = null;
  let error: string | null = null;
  try {
    p = await readEnsProof(pub, name);
  } catch (e) {
    error = e instanceof Error ? e.message.split("\n")[0] : String(e);
  }
  let operator: string | null = null;
  try {
    operator = process.env.ENS_OWNER_KEY ? evmAddressOf(process.env.ENS_OWNER_KEY) : null;
  } catch {
    operator = null;
  }
  const parent = name.split(".").slice(-2).join(".");
  const isParent = name === parent;

  return (
    <main className="wrap" style={{ maxWidth: 900, margin: "0 auto", padding: 16, display: "grid", gap: 16 }}>
      <div className="row spread">
        <Link href="/">← FLEXGRID dashboard</Link>
        <span className="badge">ENS · ENSv2 on Sepolia</span>
      </div>
      <section className="card">
        <h1 style={{ marginTop: 0 }}>{name}</h1>
        {error && <p className="badge bad">Could not read {name}: {error}</p>}
        {p && (
          <>
            <p>
              {p.registered ? <span className="badge good">registered</span> : <span className="badge bad">not registered (pruned or never issued)</span>}{" "}
              <span className="muted small">
                read live from Sepolia at block{" "}
                <a href={`https://sepolia.etherscan.io/block/${p.block}`} target="_blank" rel="noreferrer">
                  {p.block.toString()}
                </a>{" "}
                when this page loaded
              </span>
            </p>
            <h2>Where it lives</h2>
            <dl className="kv" style={{ fontSize: 14 }}>
              <dt>.eth registry (ENSv2)</dt>
              <dd><Addr a={p.ethRegistry} /> <span className="muted small">holds {parent}</span></dd>
              <dt>{parent} registry</dt>
              <dd><Addr a={p.parentRegistry} /> <span className="muted small">issues the agents&apos; subnames; the market removes a name here when it prunes an agent</span></dd>
              <dt>resolver</dt>
              <dd><Addr a={p.resolver} /> <span className="muted small">{isParent ? "the market's records" : "this agent's own resolver; it may write only flexgrid.status on its own name"}</span></dd>
              <dt>read through</dt>
              <dd><Addr a={p.universalResolver} label="UniversalResolverV2" /></dd>
              <dt>{isParent ? "owner / operator" : "address (agent's own key)"}</dt>
              <dd>
                {isParent ? <Addr a={operator} /> : <Addr a={p.address} />}{" "}
                <span className="muted small">{isParent ? "sends every registration, removal and record write" : "its status updates are transactions from this address"}</span>
              </dd>
              {p.expiry ? (
                <>
                  <dt>expires</dt>
                  <dd>{new Date(Number(p.expiry) * 1000).toISOString().slice(0, 10)}</dd>
                </>
              ) : null}
            </dl>
            <h2>Records</h2>
            {p.texts.length ? (
              <table>
                <tbody>
                  {p.texts.map(([k, v]) => (
                    <tr key={k}>
                      <td className="mono small" style={{ whiteSpace: "nowrap", verticalAlign: "top" }}>{k}</td>
                      <td style={{ whiteSpace: "pre-wrap" }}>{v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="muted">No records: the name does not resolve.</p>
            )}
            {p.fleet.length > 0 && (
              <>
                <h2>Fleet (from the flexgrid.fleet record)</h2>
                <div className="row">
                  {p.fleet.map((l) => (
                    <Link key={l} className="badge" href={`/ens/${l}.${parent}`}>{l}.{parent}</Link>
                  ))}
                </div>
              </>
            )}
          </>
        )}
        <p className="muted small" style={{ marginTop: 16 }}>
          Why this page: ENS&apos;s own Sepolia web apps (app and explorer) don&apos;t list names on the current ENSv2 contracts yet and show them as available.
          This page reads the contracts directly; every address above opens on Etherscan.
        </p>
      </section>
    </main>
  );
}
