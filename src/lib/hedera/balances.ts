/** FLEX balance of one account from the mirror node (smallest units). Lags consensus by a few seconds. */
export async function flexBalance(mirrorBase: string, tokenId: string, accountId: string, fetchImpl: typeof fetch = fetch): Promise<bigint> {
  const res = await fetchImpl(`${mirrorBase}/tokens/${tokenId}/balances?account.id=${accountId}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`mirror node ${res.status} reading balance of ${accountId}`);
  const body = (await res.json()) as { balances?: { account: string; balance: number }[] };
  const row = body.balances?.find((b) => b.account === accountId);
  return BigInt(row?.balance ?? 0);
}
