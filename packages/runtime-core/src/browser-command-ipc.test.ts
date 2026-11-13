import { expect, it } from "vitest";
import { isBrowserIpc } from "./browser-ipc.js";
import { isBrowserCommand } from "./browser-commands.js";
import {
  browserCommandLimits,
  isBrowserCommandIpc,
  isBrowserCommandReceipt,
  browserCommandReceiptMatches,
} from "./browser-command-ipc.js";
const request = {
  id: "action",
  agentId: "a",
  owner: { leaseId: "lease", executionId: "exec", conversationId: "conv", attempt: 1 },
  runtimeInstanceId: "runtime",
  hostInstanceId: "host",
  generation: "gen",
  command: { kind: "snapshot" as const },
};
const envelope = {
  type: "cwb.browser.command.request",
  version: 1,
  id: "rpc",
  runtimeInstanceId: "runtime",
  hostInstanceId: "host",
  method: "run",
  request,
};
it("strictly validates command fields without inheriting prototype method names", () => {
  expect(isBrowserCommand(request.command)).toBe(true);
  for (const command of [
    { kind: "toString" },
    { kind: "__proto__" },
    { kind: "snapshot", owner: "other" },
    { kind: "navigate", url: "javascript:alert(1)" },
    { kind: "navigate", url: "https://name:secret@example.com" },
    { kind: "fill", ref: "@e1", snapshotId: "a".repeat(36), text: "--raw" },
    { kind: "scroll", direction: "up", pixels: Infinity },
  ])
    expect(isBrowserCommand(command)).toBe(false);
  expect(isBrowserCommandIpc(envelope)).toBe(true);
  expect(isBrowserCommandIpc({ ...envelope, request: { ...request, runtimeInstanceId: "old" } })).toBe(false);
  expect(isBrowserCommandIpc({ ...envelope, request: { ...request, owner: { ...request.owner, extra: true } } })).toBe(
    false,
  );
});
it("keeps image and JSON limits separate from the original small control proof messages", () => {
  const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(20000)]).toString("base64");
  const receipt = {
    id: "action",
    generation: "gen",
    state: "applied",
    result: { kind: "image", mimeType: "image/png", data: png },
  };
  const image = {
    type: "cwb.browser.command.result",
    version: 1,
    id: "rpc",
    runtimeInstanceId: "runtime",
    hostInstanceId: "host",
    ok: true,
    receipt,
  };
  expect(isBrowserCommandIpc(image)).toBe(true);
  expect(isBrowserIpc(image)).toBe(false);
  expect(isBrowserCommandReceipt({ ...receipt, result: { ...receipt.result, mimeType: "image/jpeg" } })).toBe(false);
  expect(isBrowserCommandReceipt({ ...receipt, result: { ...receipt.result, data: "not-png" } })).toBe(false);
  expect(
    isBrowserCommandReceipt({
      ...receipt,
      result: {
        ...receipt.result,
        data: Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(browserCommandLimits.png)]).toString(
          "base64",
        ),
      },
    }),
  ).toBe(false);
  expect(
    isBrowserCommandReceipt({ ...receipt, result: { kind: "json", data: "x".repeat(browserCommandLimits.json) } }),
  ).toBe(false);
  expect(isBrowserCommandReceipt({ ...receipt, result: { kind: "json", data: { invalid: NaN } } })).toBe(false);
  expect(isBrowserCommandReceipt({ ...receipt, state: "unknown" })).toBe(false);
});
it("requires results appropriate to the originating command and matching generation", () => {
  const receipt = {
    id: "action",
    generation: "gen",
    state: "applied" as const,
    result: { kind: "json" as const, data: {} },
  };
  expect(browserCommandReceiptMatches(request, receipt)).toBe(false);
  expect(
    browserCommandReceiptMatches(request, { ...receipt, result: { ...receipt.result, snapshotId: "a".repeat(36) } }),
  ).toBe(true);
  expect(browserCommandReceiptMatches({ ...request, command: { kind: "screenshot" } }, receipt)).toBe(false);
  expect(browserCommandReceiptMatches(request, { id: "action", generation: "old", state: "unknown" })).toBe(false);
});
