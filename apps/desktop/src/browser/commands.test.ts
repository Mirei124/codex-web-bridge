import { describe, expect, it } from "vitest";
import { commandArgs, browserUrl, type BrowserCommand } from "./commands.js";
import { agentPartition, validateBounds } from "./view-host.js";
const snapshotId = "4b531b00-bbf3-4111-a052-fbd61fa9c825";
describe("browser command boundary", () => {
  it("rejects flag-shaped fill values that native global option parsing could consume", () => {
    for (const text of ["--cdp", "--session=other", "--profile", "--config", "-h"])
      expect(() => commandArgs({ kind: "fill", ref: "@e1", snapshotId, text })).toThrow();
    expect(commandArgs({ kind: "fill", ref: "@e1", snapshotId, text: "quotes ' and 中文 $()" })).toEqual([
      "fill",
      "@e1",
      "quotes ' and 中文 $()",
    ]);
  });
  it("accepts only http endpoints and structured ref actions without selectors or free paths", () => {
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "https://user:secret@example.com"])
      expect(() => browserUrl(url)).toThrow();
    expect(() => commandArgs({ kind: "click", ref: "#secret", snapshotId })).toThrow();
    expect(() => commandArgs({ kind: "screenshot", path: "/tmp/evil" } as unknown as BrowserCommand)).toThrow();
    expect(() => commandArgs({ kind: "eval", script: "1" } as unknown as BrowserCommand)).toThrow();
  });
  it("derives stable distinct persistent partitions and validates native bounds", () => {
    expect(agentPartition("a")).toBe(agentPartition("a"));
    expect(agentPartition("a")).not.toBe(agentPartition("b"));
    expect(agentPartition("a", "server-a")).not.toBe(agentPartition("a", "server-b"));
    expect(agentPartition("a", "server-a")).toBe(agentPartition("a", "server-a"));
    expect(agentPartition("../outside")).toMatch(/^persist:cwb-browser-[a-f0-9]{64}$/);
    expect(() => validateBounds({ x: 0, y: 0, width: 0, height: 50 })).toThrow();
  });
});
