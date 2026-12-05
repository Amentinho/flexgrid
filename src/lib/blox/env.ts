import { getAddress, parseEther, type Address } from "viem";
import { parseKey } from "../hedera/config";
import { governedClients, predictAccount } from "./governed";

/**
 * The governed payout account, configured from env. Undefined (feature off) unless BLOX_RECOVERY is set
 * and the operator, escrow and grid keys are present, or when BLOX_DISABLED=1.
 *   BLOX_RECOVERY   the project owner's own wallet (recovery role); never a key
 *   BLOX_REWARD_ETH_PER_KWH  reward per verified kWh, in Sepolia ETH (default 0.00001)
 */
export function governedFromEnv(env: NodeJS.ProcessEnv = process.env) {
  if (env.BLOX_DISABLED === "1" || !env.BLOX_RECOVERY || !env.ENS_OWNER_KEY || !env.ESCROW_KEY || !env.GRID_KEY) return undefined;
  const c = governedClients(env.SEPOLIA_RPC_URL, {
    owner: env.ENS_OWNER_KEY,
    broadcaster: parseKey(env.ESCROW_KEY).toStringRaw(),
    requester: parseKey(env.GRID_KEY).toStringRaw(),
  });
  const rewardWeiPerKWh = parseEther(env.BLOX_REWARD_ETH_PER_KWH || "0.00001");
  return { c, rewardWeiPerKWh, recovery: getAddress(env.BLOX_RECOVERY) as Address, account: () => predictAccount(c) };
}
export type Governed = NonNullable<ReturnType<typeof governedFromEnv>>;
