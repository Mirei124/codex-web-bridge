import { describe, it, expect } from "vitest";
import { isBrowserIpc, isBrowserControl } from "./browser-ipc.js";
const request = {
  id: "action",
  kind: "grant",
  agentId: "a",
  owner: { leaseId: "lease", executionId: "exec", conversationId: "conv", attempt: 1 },
  hostInstanceId: "host",
  runtimeInstanceId: "runtime",
};
describe("private browser IPC schema", () => {
  it("bounds and whitelists private commands, including both instance identities", () => {
    const message = {
      type: "cwb.browser.request",
      version: 1,
      id: "rpc",
      hostInstanceId: "host",
      runtimeInstanceId: "runtime",
      method: "grant",
      request,
    };
    expect(isBrowserIpc(message)).toBe(true);
    for (const invalid of [
      { ...message, version: 2 },
      { ...message, method: "eval" },
      { ...message, cdpUrl: "secret" },
      { ...message, request: { ...request, runtimeInstanceId: "other" } },
      { ...message, request: { ...request, owner: { ...request.owner, attempt: 0 } } },
      { ...message, request: { ...request, token: "x".repeat(20000) } },
    ])
      expect(isBrowserIpc(invalid)).toBe(false);
    expect(isBrowserIpc({ ...message, method: "close", request: undefined })).toBe(true);
    expect(isBrowserIpc({ ...message, method: "close" })).toBe(false);
  });
  it("never accepts arbitrary receipt fields or false ready identities", () => {
    expect(isBrowserControl({ ...request, state: "applied", generation: "new" }, true)).toBe(true);
    expect(isBrowserControl({ ...request, state: "applied", cdpUrl: "secret" }, true)).toBe(false);
    expect(
      isBrowserIpc({
        type: "cwb.browser.ready",
        version: 1,
        runtimeInstanceId: "runtime",
        available: false,
        hostInstanceId: "host",
      }),
    ).toBe(false);
  });
});

it("keeps manual IPC independent and rejects owner/extra fields or wrong host identities", () => {
  const request = {
    id: "manual",
    sessionId: "manual",
    agentId: "a",
    kind: "open",
    expectedRevision: 0,
    hostInstanceId: "host",
    runtimeInstanceId: "runtime",
  };
  const message = {
    type: "cwb.browser.request",
    version: 1,
    id: "rpc",
    method: "human",
    hostInstanceId: "host",
    runtimeInstanceId: "runtime",
    request,
  };
  expect(isBrowserIpc(message)).toBe(true);
  expect(isBrowserIpc({ ...message, method: "human-inspect" })).toBe(true);
  for (const extra of [{ owner: {} }, { generation: "fake" }, { expectedRevision: -1 }, { hostInstanceId: "other" }])
    expect(isBrowserIpc({ ...message, request: { ...request, ...extra } })).toBe(false);
});
