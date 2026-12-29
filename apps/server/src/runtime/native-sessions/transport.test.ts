import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from "node:fs/promises";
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

it("lists lightweight titles only through the new operation and drops first prompts from an offline directory", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cwb-ns13-")));
  const store = new RuntimeStorage(join(root, "runtime.sqlite"));
  const service = new RuntimeService({ store, agentDataDirectory: join(root, "owned") });
  try {
    const target = service.nativeTransport.identity();
    const source = { engine: "codex", deviceId: target.deviceId, environmentId: "a".repeat(64) } as const;
    const entry = {
      ...source,
      id: "00000000-0000-4000-8000-000000000010",
      nativeId: "native-1",
      cwd: root,
      projectId: null,
      revision: 0,
    };
    const named = { ...entry, id: "00000000-0000-4000-8000-000000000011", nativeId: "native-2" };
    store.nativeSessions.insert(entry);
    store.nativeSessions.insert(named);
    const cache = (nativeId: string, title: string) => ({
      version: "a".repeat(64),
      confirmedAt: 1,
      session: { nativeId, cwd: root, firstPrompt: "私人首句", title, archived: false },
      turns: [{ items: [{ kind: "assistant" as const, text: "私人回复" }] }],
    });
    store.nativeSessions.saveCache(entry.id, cache(entry.nativeId, "私人首句"));
    store.nativeSessions.saveCache(named.id, cache(named.nativeId, "原生标题"));
    const legacy = await service.nativeTransport.execute({ operation: "associations", target, input: {} });
    expect(legacy.value).toEqual({ entries: [entry, named] });
    const result = await service.nativeTransport.execute({ operation: "directory", target, input: { source } });
    expect(result.value).toEqual({
      entries: [
        { ...entry, title: "私人首句", titleFromPrompt: true },
        { ...named, title: "原生标题" },
      ],
    });
    expect(JSON.stringify(result)).not.toContain("私人回复");
    if (result.operation !== "directory") throw Error("wrong operation");
    store.nativeSessions.saveRemoteNativeDirectory("host", target.deviceId, target.instanceId, result.value.entries);
    expect(store.nativeSessions.remoteNativeDirectory("host", target.deviceId, target.instanceId)).toEqual([
      entry,
      { ...named, title: "原生标题" },
    ]);
    await expect(
      service.nativeTransport.execute({
        operation: "directory",
        target,
        input: {
          source: { ...source, deviceId: "not-our-device" },
        },
      }),
    ).rejects.toThrow();
  } finally {
    await service.stopOwnedExecutions();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("only accepts a watch activity projection for the requested association and active native request", async () => {
  const { isNativeSessionRequest, isNativeSessionResponse } = await import("@cwb/runtime-core");
  const identity = {
    version: 1,
    deviceId: "00000000-0000-4000-8000-000000000001",
    instanceId: "00000000-0000-4000-8000-000000000002",
  } as const;
  const nativeTurnId = "00000000-0000-4000-8000-000000000006";
  const associationId = "00000000-0000-4000-8000-000000000003";
  const input = {
    associationId,
    source: { engine: "codex", deviceId: identity.deviceId, environmentId: "a".repeat(64) },
    watchId: "00000000-0000-4000-8000-000000000004",
    after: 0,
    includeActivity: true,
  } as const;
  const request = { operation: "watch", input, target: identity } as const;
  const value = {
    sequence: 0,
    gap: false,
    events: [],
    activity: {
      revision: 0,
      queue: [{ associationId, requestId: "run", nativeTurnId, state: "active" }],
      pending: [{ executionRequestId: "run", requestId: "tool", nativeTurnId, kind: "approval", title: "工具授权" }],
    },
  };
  const response = { operation: "watch", identity, value };
  expect(isNativeSessionRequest(request)).toBe(true);
  expect(isNativeSessionResponse(response, request)).toBe(true);
  expect(isNativeSessionResponse(response, { ...request, input: { ...input, includeActivity: undefined } })).toBe(
    false,
  );
  expect(
    isNativeSessionResponse(
      {
        ...response,
        value: {
          ...value,
          activity: {
            ...value.activity,
            pending: [{ ...value.activity.pending[0], nativeTurnId: "00000000-0000-4000-8000-000000000007" }],
          },
        },
      },
      request,
    ),
  ).toBe(false);
  expect(
    isNativeSessionResponse(
      {
        ...response,
        value: {
          ...value,
          activity: {
            ...value.activity,
            queue: [{ ...value.activity.queue[0], associationId: "00000000-0000-4000-8000-000000000005" }],
          },
        },
      },
      request,
    ),
  ).toBe(false);
});

it("refreshes a directory proof while retaining precisely scoped first-send attachments", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cwb-native-start-attachments-")));
  const store = new RuntimeStorage(join(root, "runtime.sqlite"));
  const service = new RuntimeService({ store, agentDataDirectory: join(root, "managed") });
  const token = "synthetic-native-runtime-token-for-attachment-tests";
  const app = buildRuntimeApi({ service, token });
  try {
    const target = service.nativeTransport.identity();
    const call = (operation: string, input: object) =>
      app.inject({
        method: "POST",
        url: "/native-sessions",
        headers: { authorization: `Bearer ${token}` },
        payload: { operation, target, input },
      });
    const cwd = join(root, "actual");
    const outside = join(root, "outside");
    await mkdir(cwd);
    await mkdir(outside);
    await writeFile(join(cwd, "report.md"), "synthesized fixture");
    await writeFile(join(outside, "report.md"), "different fixture");
    const engine = { engine: "codex" };
    const first = (await call("selectDirectory", { path: cwd })).json().value.directoryId;
    const search = (await call("searchPaths", { ...engine, directoryId: first, query: "report" })).json().value;
    const { scopeId } = search;
    expect(search.entries).toEqual([{ kind: "file", path: "report.md" }]);
    const proof = (await call("selectDirectory", { path: cwd })).json().value.directoryId;
    const other = (await call("selectDirectory", { path: outside })).json().value.directoryId;
    const requestId = "bound-first";
    const imageId = "00000000-0000-4000-8000-000000000008";
    const data =
      "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGPUilrLgA0wYRUdtBIA8msBQRkkCsEAAAAASUVORK5CYII=";
    const upload = await call("uploadImage", {
      ...engine,
      directoryId: proof,
      requestId,
      imageId,
      data,
      offset: 0,
      total: Buffer.from(data, "base64").length,
    });
    expect(upload.statusCode).toBe(200);
    const start = vi.spyOn(service.nativeExecution, "start").mockReturnValue({ requestId, state: "active" });
    const intent = {
      ...engine,
      requestId,
      projectId: null,
      input: "看 report.md 今晚",
      imageIds: [imageId],
      paths: { scopeId, entries: [{ path: "report.md", kind: "file", start: 2, end: 11 }] },
    };
    expect((await call("start", { ...intent, directoryId: other })).statusCode).toBe(409);
    expect(start).not.toHaveBeenCalled();
    const receipt = await call("start", { ...intent, directoryId: proof });
    expect(receipt.statusCode).toBe(200);
    expect(start).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        cwd,
        input: `看 ${join(cwd, "report.md")} 今晚`,
        images: [{ mimeType: "image/png", data }],
      }),
      expect.any(Function),
    );
  } finally {
    await app.close();
    await service.stopOwnedExecutions();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("reads only the linked original workspace and keeps Git scoped to its subdirectory", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cwb-native-workspace-")));
  const store = new RuntimeStorage(join(root, "runtime.sqlite"));
  const service = new RuntimeService({ store, agentDataDirectory: join(root, "managed") });
  const token = "synthetic-native-runtime-token-for-workspace-tests";
  const app = buildRuntimeApi({ service, token });
  try {
    const repo = join(root, "repo");
    const cwd = join(repo, "inside");
    await mkdir(cwd, { recursive: true });
    await writeFile(join(cwd, "same.txt"), "inside");
    await writeFile(join(repo, "same.txt"), "outside");
    await writeFile(join(cwd, "large.txt"), Buffer.alloc(1_048_577, 65));
    const target = service.nativeTransport.identity();
    const source = { engine: "codex" as const, deviceId: target.deviceId, environmentId: "a".repeat(64) };
    vi.spyOn(service.nativeHistory, "executionEnvironment").mockResolvedValue({
      source,
      root,
      executable: "unused",
      env: { HOME: root, CODEX_HOME: root, CODEX_SQLITE_HOME: undefined },
    });
    const proof = await service.nativeSessions.confirmDiscovered({
      ...source,
      instanceId: target.instanceId,
      kind: "top-level",
      nativeId: "fixture-native",
      cwd,
    });
    const association = service.nativeSessions.associate({ source, proof, requestId: "fixture-link", projectId: null });
    const read = (request: object, override: object = {}) =>
      app.inject({
        method: "POST",
        url: "/native-sessions",
        headers: { authorization: `Bearer ${token}` },
        payload: {
          operation: "workspaceRead",
          target,
          input: { source, associationId: association.associationId, ...override, read: request },
        },
      });
    const opened = await read({ kind: "scope" });
    expect(opened.statusCode).toBe(200);
    const { scopeId } = opened.json().value.result;
    expect((await read({ kind: "file", scopeId, path: "same.txt" })).json().value.result.text).toBe("inside");
    expect((await read({ kind: "file", scopeId, path: "../same.txt" })).statusCode).toBe(400);
    expect((await read({ kind: "file", scopeId, path: join(repo, "same.txt") })).statusCode).toBe(400);
    expect((await read({ kind: "file", scopeId, path: "large.txt" })).statusCode).toBe(413);
    expect((await read({ kind: "status", scopeId })).json().value.result.available).toBe(false);
    const git = (args: string[]) =>
      execFileSync("git", args, {
        cwd: repo,
        env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
        stdio: "pipe",
      });
    git(["init"]);
    git(["add", "inside/same.txt", "same.txt"]);
    git(["-c", "user.name=QA", "-c", "user.email=qa@example.invalid", "commit", "-m", "original"]);
    await writeFile(join(cwd, "same.txt"), "inside changed");
    await writeFile(join(repo, "same.txt"), "outside changed");
    const status = (await read({ kind: "status", scopeId })).json().value.result;
    expect(status.available).toBe(true);
    expect(status.changes.filter(({ path }: { path: string }) => path === "same.txt")).toHaveLength(1);
    expect((await read({ kind: "status", scopeId, gitScope: "repository" })).statusCode).toBe(400);
    const diff = (await read({ kind: "diff", scopeId, path: "same.txt", change: "working" })).json().value.result;
    expect(diff.text).toContain("inside changed");
    expect(diff.text).not.toContain("outside changed");
    expect((await read({ kind: "scope" }, { source: { ...source, environmentId: "b".repeat(64) } })).statusCode).toBe(
      409,
    );
    await rename(cwd, join(repo, "previous"));
    await mkdir(cwd);
    expect((await read({ kind: "file", scopeId, path: "same.txt" })).statusCode).toBe(409);
  } finally {
    await app.close();
    await service.stopOwnedExecutions();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("allows one bounded embedded image reply only for its requested association and history position", async () => {
  const { isNativeSessionRequest, isNativeSessionResponse } = await import("@cwb/runtime-core");
  const target = {
    version: 1,
    deviceId: "00000000-0000-4000-8000-000000000010",
    instanceId: "00000000-0000-4000-8000-000000000020",
  };
  const input = {
    source: { engine: "codex", deviceId: target.deviceId, environmentId: "a".repeat(64) },
    associationId: "00000000-0000-4000-8000-000000000030",
    version: "b".repeat(64),
    turn: 2,
    item: 0,
    image: 1,
  };
  const request = { operation: "historyImage", input, target };
  const value = {
    associationId: input.associationId,
    version: input.version,
    turn: 2,
    item: 0,
    image: 1,
    mimeType: "image/png",
    data: "AAAA",
  };
  expect(isNativeSessionRequest(request)).toBe(true);
  expect(isNativeSessionRequest({ ...request, input: { ...input, path: "/private" } })).toBe(false);
  expect(isNativeSessionResponse({ identity: target, operation: "historyImage", value }, request as never)).toBe(true);
  expect(
    isNativeSessionResponse(
      { identity: target, operation: "historyImage", value: { ...value, image: 0 } },
      request as never,
    ),
  ).toBe(false);
  expect(
    isNativeSessionResponse(
      { identity: target, operation: "historyImage", value: { ...value, data: "https://never.example/image" } },
      request as never,
    ),
  ).toBe(false);
});
