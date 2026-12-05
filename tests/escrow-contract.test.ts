import { beforeAll, describe, expect, it } from "vitest";
import { createEVM, type EVM } from "@ethereumjs/evm";
import { Account, createAddressFromString, hexToBytes, bytesToHex } from "@ethereumjs/util";
import { decodeFunctionResult, encodeAbiParameters, encodeFunctionData, keccak256, toHex, type Abi, type Hex } from "viem";
import { compileSolidity } from "@/lib/hedera/solc";

/**
 * FlexEscrow's rules, run as real EVM bytecode with a mock of Hedera's token service at 0x167.
 * (On Hedera the real system contract answers at that address.)
 */

const HTS = "0x0000000000000000000000000000000000000167";
const TOKEN = "0x00000000000000000000000000000000000f1e00";
const SETTLER = "0x00000000000000000000000000000000000005e7";
const APPROVER = "0x000000000000000000000000000000000000a990";
const GRID = "0x0000000000000000000000000000000000006d1d";
const AGENT = "0x000000000000000000000000000000000000a6e7";
const STRANGER = "0x0000000000000000000000000000000000000bad";
const THRESHOLD = 100n; // 1.00 FLEX in smallest units

let evm: EVM;
let escrowAbi: Abi;
let htsAbi: Abi;
let escrow: Hex;
const round = (r: string) => keccak256(toHex(r));

async function call(from: string, to: string, abi: Abi, fn: string, args: unknown[] = []) {
  const data = encodeFunctionData({ abi, functionName: fn, args });
  const res = await evm.runCall({ caller: createAddressFromString(from), to: createAddressFromString(to), data: hexToBytes(data), gasLimit: 5_000_000n });
  const out = bytesToHex(res.execResult.returnValue) as Hex;
  if (res.execResult.exceptionError) return { ok: false as const, revert: out };
  return { ok: true as const, value: out === "0x" ? undefined : decodeFunctionResult({ abi, functionName: fn, data: out }) };
}
const bal = async (who: string) => (await call(STRANGER, HTS, htsAbi, "balance", [TOKEN, who])).value as bigint;
const errorName = (revert: Hex) => {
  const sel = revert.slice(0, 10);
  for (const item of escrowAbi) if (item.type === "error" && keccak256(toHex(`${item.name}(${item.inputs.map((i) => i.type).join(",")})`)).slice(0, 10) === sel) return item.name;
  return revert;
};

beforeAll(async () => {
  const c = compileSolidity({ "FlexEscrow.sol": "contracts/FlexEscrow.sol", "MockHTS.sol": "tests/contracts/MockHTS.sol" });
  escrowAbi = c.FlexEscrow.abi as Abi;
  htsAbi = c.MockHTS.abi as Abi;
  evm = await createEVM();
  await evm.stateManager.putCode(createAddressFromString(HTS), hexToBytes(c.MockHTS.deployedBytecode));
  for (const a of [SETTLER, APPROVER, STRANGER]) await evm.stateManager.putAccount(createAddressFromString(a), new Account(0n, 10n ** 18n));
  const ctor = encodeAbiParameters(
    [{ type: "address" }, { type: "address" }, { type: "address[]" }, { type: "address[]" }, { type: "uint64" }],
    [TOKEN, GRID, [SETTLER], [APPROVER], THRESHOLD],
  );
  const res = await evm.runCall({ caller: createAddressFromString(SETTLER), data: hexToBytes(`${c.FlexEscrow.bytecode}${ctor.slice(2)}`), gasLimit: 10_000_000n });
  expect(res.execResult.exceptionError).toBeUndefined();
  escrow = res.createdAddress!.toString() as Hex;
  expect((await call(SETTLER, escrow, escrowAbi, "associate")).ok).toBe(true);
  await call(STRANGER, HTS, htsAbi, "mint", [TOKEN, GRID, 10_000n]);
  await call(STRANGER, HTS, htsAbi, "mint", [TOKEN, AGENT, 1_000n]);
  await call(STRANGER, HTS, htsAbi, "approve", [TOKEN, GRID, escrow, 10_000n]);
});

describe("FlexEscrow contract", () => {
  it("opens a position by pulling the agent's approved bond and the grid's payment", async () => {
    await call(STRANGER, HTS, htsAbi, "approve", [TOKEN, AGENT, escrow, 5n]);
    const before = { grid: await bal(GRID), agent: await bal(AGENT) };
    expect((await call(SETTLER, escrow, escrowAbi, "open", [round("r1"), AGENT, 44n, 5n])).ok).toBe(true);
    expect(await bal(escrow)).toBe(49n);
    expect(await bal(GRID)).toBe(before.grid - 44n);
    expect(await bal(AGENT)).toBe(before.agent - 5n);
  });

  it("pays the agent payment + bond when at least 90% was delivered", async () => {
    const agent = await bal(AGENT);
    expect((await call(SETTLER, escrow, escrowAbi, "settle", [round("r1"), AGENT, 11_000n, 9_900n])).ok).toBe(true);
    expect(await bal(AGENT)).toBe(agent + 49n);
    expect(await bal(escrow)).toBe(0n);
    expect((await call(SETTLER, escrow, escrowAbi, "settle", [round("r1"), AGENT, 11_000n, 9_900n])).ok).toBe(false); // only once
  });

  it("forfeits the bond and refunds the payment to the grid below 90%", async () => {
    await call(STRANGER, HTS, htsAbi, "approve", [TOKEN, AGENT, escrow, 5n]);
    await call(SETTLER, escrow, escrowAbi, "open", [round("r2"), AGENT, 44n, 5n]);
    const grid = await bal(GRID);
    expect((await call(SETTLER, escrow, escrowAbi, "settle", [round("r2"), AGENT, 11_000n, 9_899n])).ok).toBe(true);
    expect(await bal(GRID)).toBe(grid + 49n);
  });

  it("cannot take a bond the agent did not approve, and nothing moves", async () => {
    const grid = await bal(GRID);
    const r = await call(SETTLER, escrow, escrowAbi, "open", [round("r3"), AGENT, 44n, 5n]);
    expect(r.ok).toBe(false);
    expect(r.ok === false && errorName(r.revert)).toBe("HtsFailed");
    expect(await bal(GRID)).toBe(grid);
  });

  it("only the settler can open or settle; only the approver can approve", async () => {
    await call(STRANGER, HTS, htsAbi, "approve", [TOKEN, AGENT, escrow, 5n]);
    const r = await call(STRANGER, escrow, escrowAbi, "open", [round("r4"), AGENT, 44n, 5n]);
    expect(r.ok === false && errorName(r.revert)).toBe("NotSettler");
    await call(SETTLER, escrow, escrowAbi, "open", [round("r4"), AGENT, 44n, 5n]);
    const s = await call(STRANGER, escrow, escrowAbi, "settle", [round("r4"), AGENT, 1n, 1n]);
    expect(s.ok === false && errorName(s.revert)).toBe("NotSettler");
  });

  it("holds a large release until the approver signs", async () => {
    await call(STRANGER, HTS, htsAbi, "approve", [TOKEN, AGENT, escrow, 20n]);
    await call(SETTLER, escrow, escrowAbi, "open", [round("r5"), AGENT, 200n, 20n]);
    const agent = await bal(AGENT);
    expect((await call(SETTLER, escrow, escrowAbi, "settle", [round("r5"), AGENT, 12_000n, 12_000n])).ok).toBe(true);
    expect(await bal(AGENT)).toBe(agent); // waiting
    const no = await call(SETTLER, escrow, escrowAbi, "approve", [round("r5"), AGENT]);
    expect(no.ok === false && errorName(no.revert)).toBe("NotApprover");
    expect((await call(APPROVER, escrow, escrowAbi, "approve", [round("r5"), AGENT])).ok).toBe(true);
    expect(await bal(AGENT)).toBe(agent + 220n);
  });

  it("cancels an open position back to where the money came from", async () => {
    // r4 is still open: 44 from the grid, 5 from the agent
    const grid = await bal(GRID);
    const agent = await bal(AGENT);
    expect((await call(SETTLER, escrow, escrowAbi, "cancel", [round("r4"), AGENT])).ok).toBe(true);
    expect(await bal(GRID)).toBe(grid + 44n);
    expect(await bal(AGENT)).toBe(agent + 5n);
    expect(await bal(escrow)).toBe(0n);
    expect((await call(STRANGER, escrow, escrowAbi, "held")).value).toBe(0n);
  });
});

describe("mainEvmAddress", () => {
  it("uses the account's public-key alias when the mirror node reports one, else long-zero", async () => {
    const { mainEvmAddress, longZero } = await import("@/lib/hedera/flex-escrow");
    const seen: string[] = [];
    const fetchMock = async (url: string) => {
      seen.push(url);
      const evm = url.endsWith("0.0.501") ? "0x28d5bffcbe261345cb86e69a7f5fd9a14a4724c0" : null;
      return new Response(JSON.stringify({ evm_address: evm }), { status: 200 });
    };
    const real = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      expect(await mainEvmAddress("https://m/api/v1", "0.0.501")).toBe("0x28d5bffcbe261345cb86e69a7f5fd9a14a4724c0");
      expect(await mainEvmAddress("https://m/api/v1", "0.0.502")).toBe(longZero("0.0.502"));
      await mainEvmAddress("https://m/api/v1", "0.0.501"); // cached
      expect(seen).toEqual(["https://m/api/v1/accounts/0.0.501", "https://m/api/v1/accounts/0.0.502"]);
    } finally {
      globalThis.fetch = real;
    }
  });
});
