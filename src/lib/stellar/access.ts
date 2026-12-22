/**
 * Who may spend testnet funds from the Stellar screens. Same rules as the Hedera dashboard (localhost in
 * development, ADMIN_TOKEN, or PUBLIC_DEMO=on with limits), kept here so the two stay independent.
 */
import { timingSafeEqual } from "node:crypto";

export function access(req: { headers: Headers; url: string }, env: NodeJS.ProcessEnv = process.env): { ok: true; public: boolean } | { ok: false; status: number; error: string } {
  const host = new URL(req.url).hostname;
  if (env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) return { ok: true, public: false };
  const expected = env.ADMIN_TOKEN;
  const given = req.headers.get("x-admin-token") ?? "";
  if (expected && given) {
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    if (a.length === b.length && timingSafeEqual(a, b)) return { ok: true, public: false };
  }
  if (env.PUBLIC_DEMO === "on") return { ok: true, public: true };
  return { ok: false, status: 403, error: "This deployment is read-only." };
}
