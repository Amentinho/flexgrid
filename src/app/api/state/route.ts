import { loadDashboard } from "@/lib/dashboard/load";

// Always fresh: the market changes with every round on HCS.
export const dynamic = "force-dynamic";

/** Public, read-only: the whole dashboard view, rebuilt from HCS, ENS, the mirror node and REE. */
export async function GET() {
  try {
    const view = await loadDashboard();
    return Response.json(view, { headers: { "Cache-Control": "no-store", "x-build-id": process.env.NEXT_PUBLIC_BUILD_ID ?? "" } });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
