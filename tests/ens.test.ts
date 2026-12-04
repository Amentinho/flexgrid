import { describe, expect, it } from "vitest";
import { decodeFunctionData, namehash } from "viem";
import { FLEET, device } from "@/lib/agents/fleet";
import { resolverAbi, resolverSalt, registrySalt } from "@/lib/ens/contracts";
import { ethLabel, evmAddressOf } from "@/lib/ens/chain";
import { AGENT_WRITABLE_KEY, KEY, agentRecords, dnsName, gridRecords, mandateSummary, parentRecords, recordCalls, statusLine } from "@/lib/ens/records";

const refs = { parent: "flexgrid.eth", network: "testnet", tokenId: "0.0.100", topicId: "0.0.200" };

describe("ENS records", () => {
  it("parent publishes the fleet, the Hedera ids and an ENSIP-26 agent-context", () => {
    const r = Object.fromEntries(parentRecords(refs, ["grid", "ev"]));
    expect(r[KEY.fleet]).toBe("grid,ev");
    expect(r[KEY.token]).toBe("0.0.100");
    expect(r[KEY.topic]).toBe("0.0.200");
    expect(r["agent-context"]).toMatch(/^# flexgrid\.eth/);
    expect(r[KEY.description]).toMatch(/SIMULATED/);
    expect(r[KEY.web]).toBeUndefined();
    expect(Object.fromEntries(parentRecords({ ...refs, webUrl: "https://example.test" }, []))["agent-endpoint[web]"]).toBe("https://example.test");
  });

  it("each load agent publishes its role, Hedera account, mandate and a status it may update", () => {
    for (const d of FLEET) {
      const r = Object.fromEntries(agentRecords(refs, d, "0.0.7"));
      expect(r[KEY.role]).toBe("load");
      expect(r[KEY.hedera]).toBe("0.0.7");
      expect(r[KEY.mandate]).toBe(mandateSummary(d.mandate));
      expect(r[KEY.status]).toBe("active");
      expect(r["agent-context"]).toContain(`${d.label}.flexgrid.eth`);
      expect(r["agent-context"]).toMatch(/SIMULATED/);
      // keep record writes cheap
      expect(r["agent-context"].length).toBeLessThan(600);
    }
    expect(AGENT_WRITABLE_KEY).toBe(KEY.status);
    expect(Object.fromEntries(gridRecords(refs, "0.0.9"))[KEY.role]).toBe("grid");
  });

  it("mandates read as plain limits", () => {
    expect(mandateSummary(device("ev").mandate)).toBe("EV 11 kW charger; battery must reach 52 of 64 kWh by 07:00 UTC");
    expect(mandateSummary(device("workshop").mandate)).toMatch(/never during booked jobs 8-12, 13-16 UTC/);
  });

  it("record calls target the name's namehash, as the deployed resolver expects", () => {
    const calls = recordCalls("ev.flexgrid.eth", [["description", "x"]], "0x28D5bfFcBe261345cB86E69A7f5FD9a14A4724C0");
    const text = decodeFunctionData({ abi: resolverAbi, data: calls[0] });
    expect(text.functionName).toBe("setText");
    expect(text.args).toEqual([namehash("ev.flexgrid.eth"), "description", "x"]);
    const addr = decodeFunctionData({ abi: resolverAbi, data: calls[1] });
    expect(addr.functionName).toBe("setAddr");
    expect(dnsName("ev.flexgrid.eth")).toBe("0x02657608666c65786772696403657468" + "00");
  });

  it("status line summarises the last three awarded rounds", () => {
    expect(statusLine([])).toBe("active; last 0 awarded: none; 0 failures");
    expect(statusLine([false, true, true, false])).toBe("active; last 3 awarded: ok ok fail; 1 failure");
    expect(statusLine([true], true)).toBe("pruned");
  });
});

describe("ENS helpers", () => {
  it("salts are deterministic and differ per owner / name", () => {
    const a = "0x28D5bfFcBe261345cB86E69A7f5FD9a14A4724C0" as const;
    const b = "0x548a4a51F6837A719E118BA6822fD34D6030945d" as const;
    expect(resolverSalt(a)).toBe(resolverSalt(a));
    expect(resolverSalt(a)).not.toBe(resolverSalt(b));
    expect(registrySalt(namehash("flexgrid.eth"))).not.toBe(registrySalt(namehash("other.eth")));
  });

  it("accepts only second-level .eth parents and raw secp256k1 keys", () => {
    expect(ethLabel("FlexGrid.eth")).toBe("flexgrid");
    expect(() => ethLabel("a.flexgrid.eth")).toThrow();
    expect(() => ethLabel("flexgrid.xyz")).toThrow();
    // well-known test key (Hardhat account #0), never used for anything real
    expect(evmAddressOf("ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80")).toBe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
    expect(() => evmAddressOf("302e0201")).toThrow();
  });
});
