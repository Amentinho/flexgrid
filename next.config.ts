import type { NextConfig } from "next";

/** PRODUCT=stellar builds the Stellar app on its own: "/" opens it and the other market's pages and APIs are gone. */
const stellarOnly = process.env.PRODUCT === "stellar";

const nextConfig: NextConfig = {
  // The Hedera SDK uses gRPC/Node APIs; keep it out of the client bundle.
  serverExternalPackages: ["@hiero-ledger/sdk"],
  // One id per build, inlined in both the page and the API: an open page that sees a newer id reloads itself.
  env: { NEXT_PUBLIC_BUILD_ID: String(Date.now()), NEXT_PUBLIC_PRODUCT: stellarOnly ? "stellar" : "" },
  async rewrites() {
    if (!stellarOnly) return [];
    return {
      // beforeFiles: these win over the pages and route handlers that exist at the same paths.
      beforeFiles: [
        { source: "/", destination: "/stellar" },
        { source: "/ens/:path*", destination: "/not-in-this-product" },
        { source: "/api/:path((?!stellar/).*)", destination: "/not-in-this-product" },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
