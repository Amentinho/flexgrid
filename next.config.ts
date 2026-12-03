import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The Hedera SDK uses gRPC/Node APIs; keep it out of the client bundle.
  serverExternalPackages: ["@hiero-ledger/sdk"],
};

export default nextConfig;
