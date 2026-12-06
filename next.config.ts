import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The Hedera SDK uses gRPC/Node APIs; keep it out of the client bundle.
  serverExternalPackages: ["@hiero-ledger/sdk"],
  // One id per build, inlined in both the page and the API: an open page that sees a newer id reloads itself.
  env: { NEXT_PUBLIC_BUILD_ID: String(Date.now()) },
};

export default nextConfig;
