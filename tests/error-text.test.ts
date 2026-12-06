import { describe, expect, it } from "vitest";
import { errorText } from "@/lib/dashboard/error";

describe("errorText", () => {
  it("reads Error, SDK-style objects and plain values", () => {
    expect(errorText(new Error("boom\nstack"))).toBe("boom");
    expect(errorText({ shortMessage: "TargetNotWhitelisted", details: 1 })).toBe("TargetNotWhitelisted");
    expect(errorText({ code: 3, data: 10n })).toBe('{"code":3,"data":"10"}');
    expect(errorText("plain")).toBe("plain");
  });
});
