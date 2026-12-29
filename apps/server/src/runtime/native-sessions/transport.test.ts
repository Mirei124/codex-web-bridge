import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { buildRuntimeApi } from "../api.js";
import { RuntimeService } from "../service.js";

it("authenticates the native session protocol and rejects unlisted actions and unavailable decisions", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cwb-ns11-")));
  const store = new RuntimeStorage(join(root, "runtime.sqlite"));
  const service = new RuntimeService({ store, agentDataDirectory: join(root, "owned") });
  const token = "synthetic-ns11-runtime-token-with-length";
  const app = buildRuntimeApi({ service, token });
  try {
    const path = "/native-sessions/capabilities";
    expect((await app.inject({ url: path })).statusCode).toBe(401);
    const headers = { authorization: `Bearer ${token}` };
    const identity = await app.inject({ url: path, headers });
    expect(identity.statusCode).toBe(200);
    expect(identity.json()).toEqual({
      version: 1,
      instanceId: service.instanceId,
      deviceId: service.nativeSessions.deviceId,
    });
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/native-sessions",
          headers,
          payload: {
            operation: "raw-rpc",
            target: identity.json(),
            input: { path: "/elsewhere" },
          },
        })
      ).statusCode,
    ).toBe(400);
    vi.spyOn(service.nativeExecution, "currentPending").mockReturnValue({
      method: "item/fileChange/requestApproval",
      params: { path: "/tmp/file", grantRoot: "/tmp", availableDecisions: ["accept", "decline"] },
      requestId: "prompt",
      nativeTurnId: "turn",
      executionId: "execution",
      conversationId: "conversation",
      attempt: 1,
    });
    const approve = vi.spyOn(service.nativeExecution, "respondApproval").mockResolvedValue();
    const grant = (decision: string) =>
      app.inject({
        method: "POST",
        url: "/native-sessions",
        headers,
        payload: {
          operation: "approval",
          target: identity.json(),
          input: {
            associationId: "00000000-0000-4000-8000-000000000003",
            source: { engine: "codex", deviceId: service.nativeSessions.deviceId, environmentId: "a".repeat(64) },
            requestId: "req",
            nativeTurnId: "turn",
            pendingRequestId: "prompt",
            decision,
          },
        },
      });
    expect((await grant("accept")).statusCode).toBe(409);
    expect((await grant("cancel")).statusCode).toBe(409);
    expect(approve).not.toHaveBeenCalled();
    expect((await grant("decline")).statusCode).toBe(200);
    expect(approve).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ decision: "decline" }));
  } finally {
    await app.close();
    await service.stopOwnedExecutions();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("isolates response projections by operation, association, request, and device", async () => {
  const { isNativeSessionResponse } = await import("@cwb/runtime-core");
  const target = {
    version: 1,
    instanceId: "00000000-0000-4000-8000-000000000001",
    deviceId: "00000000-0000-4000-8000-000000000002",
  } as const;
  const source = {
    engine: "codex",
    deviceId: "00000000-0000-4000-8000-000000000002",
    environmentId: "a".repeat(64),
  } as const;
  const history = {
    operation: "history",
    target,
    input: { associationId: "00000000-0000-4000-8000-000000000003", source },
  } as const;
  const safe = {
    operation: "history",
    identity: target,
    value: { associationId: "00000000-0000-4000-8000-000000000003", state: "ready" },
  };
  expect(isNativeSessionResponse(safe, history)).toBe(true);
  expect(
    isNativeSessionResponse(
      { ...safe, value: { ...safe.value, associationId: "00000000-0000-4000-8000-000000000004" } },
      history,
    ),
  ).toBe(false);
  expect(isNativeSessionResponse({ ...safe, value: { ...safe.value, controlTurns: [] } }, history)).toBe(false);
  expect(isNativeSessionResponse({ ...safe, value: null }, history)).toBe(false);
  expect(
    isNativeSessionResponse(
      { ...safe, identity: { ...target, instanceId: "00000000-0000-4000-8000-000000000005" } },
      history,
    ),
  ).toBe(false);
  const lookup = { operation: "executionReceipt", target, input: { engine: "codex", requestId: "req-a" } } as const;
  expect(
    isNativeSessionResponse(
      {
        operation: lookup.operation,
        identity: target,
        value: { requestId: "req-b", state: "completed" },
      },
      lookup,
    ),
  ).toBe(false);
});

it("keeps original question labels and approves confirmed empty MCP inputs only", async () => {
  const { nativePending } = await import("./transport-projection.js");
  const base = {
    requestId: "req",
    nativeTurnId: "turn",
    executionId: "execution",
    conversationId: "conversation",
    attempt: 1,
  };
  const projection = (request: Parameters<typeof nativePending>[1]) => nativePending("execution", request);
  expect(
    projection({
      ...base,
      method: "user.questions",
      toolName: "AskUserQuestion",
      input: { questions: [{ question: "选哪个？", options: [{ label: "  保留空格  " }], multiSelect: true }] },
    }).questions,
  ).toEqual([{ id: "q0", question: "选哪个？", options: ["  保留空格  "], multiSelect: true }]);
  expect(
    projection({
      ...base,
      method: "tool.approval",
      toolName: "mcp__probe__ping",
      input: {},
    }).approval?.decisions,
  ).toContain("accept");
  expect(
    projection({
      ...base,
      method: "tool.approval",
      toolName: "mcp__probe__ping",
      input: { path: "/tmp/file", unsupported: "sensitive" },
    }).approval?.decisions,
  ).not.toContain("accept");
});

it("only offers engine-supported decisions with a complete one-time approval scope", async () => {
  const { nativePending } = await import("./transport-projection.js");
  const base = {
    requestId: "req",
    nativeTurnId: "turn",
    executionId: "execution",
    conversationId: "conversation",
    attempt: 1,
  };
  const command = "echo ready";
  const project = (
    params: Extract<Parameters<typeof nativePending>[1], { params: unknown }>["params"],
    method = "item/commandExecution/requestApproval",
  ) => nativePending("execution", { ...base, method, params }).approval;
  expect(project({ command, availableDecisions: ["decline", "acceptForSession"] })?.decisions).toEqual(["decline"]);
  expect(project({ command, availableDecisions: [] })?.decisions).toEqual([]);
  expect(
    project({ command, networkApprovalContext: { protocol: "https" }, domain: "unrelated.example" })?.decisions,
  ).not.toContain("accept");
  expect(
    project({ command, networkApprovalContext: { host: "example.test", protocol: "https", port: 8443 } }),
  ).toMatchObject({
    host: "https://example.test:8443",
    decisions: ["accept", "decline", "cancel"],
  });
  expect(project({ command, networkApprovalContext: { host: "a".repeat(241) } })).toMatchObject({
    decisions: ["decline", "cancel"],
  });
  expect(project({ path: "/tmp/file", grantRoot: "/tmp" }, "item/fileChange/requestApproval")?.decisions).not.toContain(
    "accept",
  );
  expect(
    nativePending("execution", {
      ...base,
      method: "tool.approval",
      toolName: "mcp__probe__" + "a".repeat(100),
      input: {},
    }),
  ).toMatchObject({ title: "原生工具需要批准", approval: { decisions: ["decline", "cancel"] } });
});
