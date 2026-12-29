import { it, expect, vi } from "vitest";
import { WorkbenchApiClient } from "./api-client.js";
import { createWorkbenchBroker } from "./broker.js";
import { createGroupInput } from "./group-policy.js";
import type { DesktopState } from "@cwb/desktop-contracts";
class Host extends WorkbenchApiClient {
  request = vi.fn(async (_method: string, path: string, body?: unknown): Promise<unknown> => {
    if (path === "/directories/select") return { instanceId: "instance-a", path: "/server" };
    return body ?? {};
  });
  state(): DesktopState {
    return { status: "ready", ownership: "attached", instanceId: "instance-a" };
  }
  protected async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    return (await this.request(method, path, body)) as T;
  }
}
it("isolates bootstrap confirmations by broker and keeps passwords out of the fingerprint preview", async () => {
  const host = new Host(),
    a = createWorkbenchBroker({ host, quit: vi.fn() }),
    b = createWorkbenchBroker({ host, quit: vi.fn() });
  const challengeId = "00000000-0000-4000-8000-000000000001",
    fingerprint = "SHA256:" + "a".repeat(43),
    target = { hostname: "example.test", port: 22, username: "user", authentication: "password" };
  const call = (broker: typeof a, action: string, value: unknown) =>
    Promise.resolve().then(() => broker.actions.get("workbench:" + action)!(value));
  try {
    await expect(call(a, "preview-remote-bootstrap", { ...target, password: "forbidden" })).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(
      call(a, "preview-remote-bootstrap", { ...target, authentication: "identity-file", identityFile: "/private/key" }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(host.request).not.toHaveBeenCalled();
    host.request.mockResolvedValueOnce({
      challengeId,
      fingerprint,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    });
    await call(a, "preview-remote-bootstrap", target);
    expect(host.request).toHaveBeenLastCalledWith("POST", "/remote-bootstrap/preview", target);
    const confirm = { challengeId, fingerprint, password: "single-use-password" };
    await expect(call(b, "probe-remote-bootstrap", confirm)).rejects.toMatchObject({ statusCode: 409 });
    await call(a, "probe-remote-bootstrap", confirm);
    expect(host.request).toHaveBeenLastCalledWith("POST", "/remote-bootstrap/probe", confirm);
    await expect(call(a, "probe-remote-bootstrap", confirm)).rejects.toMatchObject({ statusCode: 409 });
  } finally {
    a.close();
    b.close();
  }
});
it("exposes only fixed trace reads and rejects unrecognized scope fields before dispatch", async () => {
  const host = new Host(),
    broker = createWorkbenchBroker({ host, quit: vi.fn() });
  const call = (channel: string, input: unknown) =>
    Promise.resolve().then(() => broker.actions.get("workbench:" + channel)!(input));
  const hostId = "00000000-0000-4000-8000-000000000001",
    instanceId = "00000000-0000-4000-8000-000000000002";
  try {
    await call("conversation-traces", { conversationId: "c", after: 5, limit: 20 });
    expect(host.request).toHaveBeenLastCalledWith("GET", "/conversations/c/traces?after=5&limit=20", undefined);
    await call("remote-conversation-traces", { hostId, instanceId, conversationId: "c", through: 9 });
    expect(host.request).toHaveBeenLastCalledWith(
      "GET",
      `/remote-hosts/${hostId}/runtime/conversations/c/traces?instanceId=${instanceId}&through=9`,
      undefined,
    );
    host.request.mockClear();
    await expect(call("conversation-traces", { conversationId: "c", url: "/snapshot" })).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(
      call("remote-conversation-traces", { hostId, instanceId, conversationId: "c", after: -1 }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(host.request).not.toHaveBeenCalled();
  } finally {
    broker.close();
  }
});
it("isolates each broker's directory authorization and disposes all session state listeners", async () => {
  const host = new Host(),
    a = createWorkbenchBroker({ host, quit: vi.fn() }),
    b = createWorkbenchBroker({ host, quit: vi.fn() });
  expect(host.listenerCount("state")).toBe(4);
  const run = (broker: typeof a, channel: string, value?: unknown) =>
    Promise.resolve().then(() => broker.actions.get("workbench:" + channel)!(value));
  try {
    await run(a, "select-primary-source", { purpose: "cwd", path: "/server" });
    const input = { id: "conversation", agentId: "agent", cwd: "/server" };
    await expect(run(b, "create-conversation", input)).rejects.toMatchObject({ statusCode: 400 });
    expect(host.request).toHaveBeenCalledTimes(1);
    await run(a, "create-conversation", input);
    expect(host.request).toHaveBeenLastCalledWith("POST", "/conversations", expect.objectContaining(input));
    await expect(run(a, "choose-directory")).rejects.toMatchObject({ statusCode: 400 });
    expect(a.actions.has("workbench:primary-source-request")).toBe(false);
    a.close();
    expect(host.listenerCount("state")).toBe(2);
    expect(a.actions.size).toBe(0);
  } finally {
    a.close();
    b.close();
  }
  expect(host.listenerCount("state")).toBe(0);
});
it("keeps unknown upstream failures unknown and rejects invalid input before dispatch", async () => {
  const host = new Host(),
    broker = createWorkbenchBroker({ host, quit: vi.fn() });
  const action = broker.actions.get("workbench:create-agent")!;
  try {
    expect(() => action({ id: "agent", name: "Agent", engine: "codex", url: "http://untrusted" })).toThrow(
      expect.objectContaining({ statusCode: 400 }),
    );
    expect(host.request).not.toHaveBeenCalled();
    host.request.mockRejectedValueOnce(Error("transport lost"));
    await expect(action({ id: "agent", name: "Agent", engine: "codex" })).rejects.not.toHaveProperty("statusCode");
  } finally {
    broker.close();
  }
});
it("requires MCP-purpose grants per session and revokes confirmation authority after connection loss", async () => {
  const host = new Host(),
    previewId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  host.request.mockImplementation(async (_method, path, body) =>
    path === "/resources/mcp-imports/preview" ? { id: previewId, source: "codex", items: [] } : (body ?? {}),
  );
  const a = createWorkbenchBroker({ host, quit: vi.fn() }),
    b = createWorkbenchBroker({ host, quit: vi.fn() });
  const run = (broker: typeof a, operation: string, value?: unknown) =>
    Promise.resolve().then(() => broker.actions.get("workbench:" + operation)!(value));
  try {
    const input = { source: "codex", path: "/server/config.toml" };
    await run(a, "select-primary-source", { purpose: "codex-config", path: input.path });
    await expect(run(a, "preview-native-mcp-import", input)).rejects.toMatchObject({ statusCode: 400 });
    await run(a, "select-primary-source", { purpose: "codex-mcp", path: input.path });
    await expect(run(b, "preview-native-mcp-import", input)).rejects.toMatchObject({ statusCode: 400 });
    await expect(run(a, "preview-native-mcp-import", { ...input, ignored: true })).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(await run(a, "preview-native-mcp-import", input)).toMatchObject({ id: previewId });
    host.emit("state", { status: "failed" });
    await expect(run(a, "confirm-native-mcp-import", previewId)).rejects.toMatchObject({ statusCode: 400 });
    expect(host.request.mock.calls.filter(([, path]) => path.endsWith("/confirm"))).toHaveLength(0);
  } finally {
    a.close();
    b.close();
  }
});

it("exposes exactly five fixed browser reads to readonly clients without registering native control", async () => {
  const host = new Host(),
    broker = createWorkbenchBroker({ host, quit: vi.fn() });
  try {
    for (const [channel, path] of [
      ["browser-page", "/browsers/agents/a"],
      ["browser-review", "/browsers/agents/a/review"],
      ["browser-operation", "/browsers/operations/a"],
      ["browser-review-receipt", "/browsers/review-confirmations/a"],
    ]) {
      const action = broker.actions.get("workbench:" + channel)!;
      await action("a");
      expect(host.request).toHaveBeenLastCalledWith("GET", path, undefined);
      const before = host.request.mock.calls.length;
      for (const input of [undefined, { id: "a", url: "http://evil" }, "../a", "a?extra=1"])
        expect(() => action(input)).toThrow(expect.objectContaining({ statusCode: 400 }));
      expect(host.request).toHaveBeenCalledTimes(before);
    }
    await broker.actions.get("workbench:browser-pages")!(undefined);
    expect(host.request).toHaveBeenLastCalledWith("GET", "/browsers", undefined);
    expect(() => broker.actions.get("workbench:browser-pages")!({})).toThrow(
      expect.objectContaining({ statusCode: 400 }),
    );
    for (const channel of [
      "browser-page-metadata",
      "take-over-browser",
      "finish-browser",
      "confirm-browser-review",
      "reconcile-browser",
      "read-browser-chrome-layout",
      "configure-browser-chrome",
      "select-browser-panel",
      "layout-browser-panel",
      "navigate-browser-panel",
    ])
      expect(broker.actions.has("workbench:" + channel)).toBe(false);
  } finally {
    broker.close();
  }
});
it("requires session directory grant for changed defaults and rejects malformed settings before dispatch", async () => {
  const host = new Host();
  host.request.mockImplementation(async (method, path, body) =>
    path === "/workbench-preferences" && method === "GET"
      ? { preferences: { revision: 0, defaultCwd: "/default", defaultAgentId: null, onboardingHandled: false } }
      : path === "/directories/select"
        ? { instanceId: "instance-a", path: "/server" }
        : body,
  );
  const broker = createWorkbenchBroker({ host, quit: vi.fn() });
  const save = broker.actions.get("workbench:save-preferences")!;
  const input = { expectedRevision: 0, defaultAgentId: null, defaultCwd: "/server", onboardingHandled: true };
  try {
    await expect(save({ ...input, url: "http://evil" })).rejects.toMatchObject({ statusCode: 400 });
    expect(host.request).not.toHaveBeenCalled();
    await expect(save(input)).rejects.toMatchObject({ statusCode: 400 });
    await broker.actions.get("workbench:select-primary-source")!({ purpose: "cwd", path: "/server" });
    await save(input);
    expect(host.request).toHaveBeenLastCalledWith("POST", "/workbench-preferences", input);
  } finally {
    broker.close();
  }
});
it("keeps default first-message paths Server-owned and explicit paths session-authorized with narrow title/receipt operations", async () => {
  const host = new Host(),
    broker = createWorkbenchBroker({ host, quit: vi.fn() }),
    start = broker.actions.get("workbench:start-conversation")!,
    rename = broker.actions.get("workbench:rename-conversation")!;
  const input = {
    id: "request",
    conversationId: "conversation",
    executionId: "execution",
    input: "message",
    preferencesRevision: 0,
  };
  try {
    expect(() => start({ ...input, cwd: "/server" })).toThrow(expect.objectContaining({ statusCode: 400 }));
    expect(() => start({ ...input, unexpected: true })).toThrow(expect.objectContaining({ statusCode: 400 }));
    expect(host.request).not.toHaveBeenCalled();
    await start(input);
    expect(host.request).toHaveBeenLastCalledWith("POST", "/conversation-starts", input);
    await broker.actions.get("workbench:select-primary-source")!({ purpose: "cwd", path: "/server" });
    await start({ ...input, cwd: "/server" });
    expect(host.request).toHaveBeenLastCalledWith("POST", "/conversation-starts", { ...input, cwd: "/server" });
    await broker.actions.get("workbench:conversation-start-receipt")!("request");
    expect(host.request).toHaveBeenLastCalledWith("GET", "/conversation-starts/request", undefined);
    expect(() =>
      rename({ conversationId: "conversation", expectedRevision: 0, title: "title", agentId: "evil" }),
    ).toThrow(expect.objectContaining({ statusCode: 400 }));
    await rename({ conversationId: "conversation", expectedRevision: 0, title: "title" });
    expect(host.request).toHaveBeenLastCalledWith("POST", "/conversations/conversation/title", {
      expectedRevision: 0,
      title: "title",
    });
  } finally {
    broker.close();
  }
});
it("maps atomic Agent setup and receipt without accepting credentials or ignored preference options", async () => {
  const host = new Host(),
    broker = createWorkbenchBroker({ host, quit: vi.fn() }),
    setup = broker.actions.get("workbench:setup-agent")!;
  const input = {
    id: "setup",
    agentId: "agent",
    engine: "codex",
    name: "助手",
    configurationId: null,
    setDefault: false,
  };
  try {
    expect(() => setup({ ...input, key: "secret" })).toThrow(expect.objectContaining({ statusCode: 400 }));
    expect(() => setup({ ...input, expectedPreferencesRevision: 0 })).toThrow(
      expect.objectContaining({ statusCode: 400 }),
    );
    expect(host.request).not.toHaveBeenCalled();
    expect(() => setup({ ...input, avatar: "https://example.com/avatar.png" })).toThrow(
      expect.objectContaining({ statusCode: 400 }),
    );
    await setup(input);
    expect(host.request).toHaveBeenLastCalledWith("POST", "/agent-setups", input);
    await broker.actions.get("workbench:agent-setup-receipt")!("setup");
    expect(host.request).toHaveBeenLastCalledWith("GET", "/agent-setups/setup", undefined);
    const target = {
      hostId: "eaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      instanceId: "faaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    };
    const intent = {
      ...input,
      avatar: "🐼",
      initialPrompt: "starting prompt",
      initialMemory: "starting memory",
      resourceIds: [],
    };
    const path = `/remote-hosts/${target.hostId}/runtime/agent-setups`;
    await setup({ ...intent, target });
    expect(host.request).toHaveBeenLastCalledWith("POST", path, { instanceId: target.instanceId, intent });
    const receipt = broker.actions.get("workbench:agent-setup-receipt")!;
    await receipt({ id: input.id, target });
    expect(host.request).toHaveBeenLastCalledWith(
      "GET",
      `${path}/${input.id}?instanceId=${target.instanceId}`,
      undefined,
    );
    expect(() => setup({ ...intent, target: { ...target, token: "secret" } })).toThrow(
      expect.objectContaining({ statusCode: 400 }),
    );
  } finally {
    broker.close();
  }
});

it("opens a Skill directory only when the registered runtime is still proven local", async () => {
  const host = new Host();
  const state = vi.spyOn(host, "state");
  const root = "/registered/original";
  const source = vi.spyOn(host, "skillSource").mockResolvedValue({
    sourceRoot: root,
    canonicalRoot: root,
    hash: "hash",
    description: "Fixture",
    nativeName: "fixture",
    markdown: "",
    files: [],
    directories: [],
    bytes: 0,
  });
  const open = vi.fn(async () => {});
  const broker = createWorkbenchBroker({ host, openSkillFolder: open, quit: vi.fn() });
  const action = broker.actions.get("workbench:open-skill-folder")!;
  const id = "00000000-0000-4000-8000-000000000001";
  const attached = { status: "ready", ownership: "attached", instanceId: "instance-a" } as const;
  state.mockReturnValue({ ...attached, browserControl: "readonly" });
  await expect(action(id)).rejects.toMatchObject({ statusCode: 403 });
  expect(source).not.toHaveBeenCalled();
  state.mockReturnValue({ ...attached, browserControl: "native" });
  await action(id);
  expect(open).toHaveBeenCalledExactlyOnceWith(root);
  state
    .mockReturnValueOnce({ ...attached, browserControl: "native" })
    .mockReturnValueOnce({ ...attached, browserControl: "readonly" });
  await expect(action(id)).rejects.toMatchObject({ statusCode: 409 });
  expect(open).toHaveBeenCalledTimes(1);
});

it("opens a local preview only for the current verified primary and never probes from the broker", async () => {
  const host = new Host();
  const state = vi.spyOn(host, "state");
  const open = vi.fn(async () => {});
  const desktop = createWorkbenchBroker({ host, openPreviewAddress: open, quit: vi.fn() });
  const dashboard = createWorkbenchBroker({ host, quit: vi.fn() });
  try {
    const show = desktop.actions.get("workbench:open-preview-address")!;
    const address = "http://[::ffff:127.0.0.1]:3000/demo(v2)";
    await expect(show({ address, primaryInstanceId: "instance-a" })).rejects.toMatchObject({ statusCode: 403 });
    state.mockReturnValue({
      status: "ready",
      ownership: "attached",
      browserControl: "native",
      instanceId: "instance-a",
    });
    await expect(show({ address, primaryInstanceId: "old-primary" })).rejects.toMatchObject({ statusCode: 403 });
    await expect(show({ address })).rejects.toMatchObject({ statusCode: 403 });
    await expect(show({ address: "file:///tmp/preview" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(show({ address: "http://[::]:3000" })).rejects.toMatchObject({ statusCode: 400 });
    await show({ address, primaryInstanceId: "instance-a" });
    await show({ address: "http://worker.example.test:3000/#demo" });
    await expect(dashboard.actions.get("workbench:open-preview-address")!({ address })).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(open.mock.calls).toEqual([[address], ["http://worker.example.test:3000/#demo"]]);
    expect(host.request).not.toHaveBeenCalled();
  } finally {
    desktop.close();
    dashboard.close();
  }
});

it("checks initial group member directory authorization on the exact primary and Worker sources", () => {
  const hostId = "11111111-1111-4111-8111-111111111111";
  const instanceId = "22222222-2222-4222-8222-222222222222";
  const selectionId = "33333333-3333-4333-8333-333333333333";
  const cwd = "/worker/selected";
  const selected = {
    hostId,
    instanceId,
    selectionId,
    path: cwd,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  const grants = new Map([[selectionId, selected]]);
  const local = new Set(["/primary/recent"]);
  const input = {
    id: "g",
    name: "跨设备",
    assistantMemberId: "remote",
    members: [{ id: "local", agentId: "same", conversationId: "local-new", cwd: "/primary/recent" }],
    remoteMembers: [
      { id: "remote", agentId: "same", conversationId: "remote-new", hostId, instanceId, selectionId, cwd },
    ],
  };
  expect(createGroupInput(input, local, grants)).toEqual(input);
  expect(() => createGroupInput(input, new Set(), grants)).toThrow();
  expect(() => createGroupInput(input, local, new Map())).toThrow();
  expect(() =>
    createGroupInput({ ...input, remoteMembers: [{ ...input.remoteMembers[0], cwd: "/foreign" }] }, local, grants),
  ).toThrow();
  expect(() =>
    createGroupInput({ ...input, remoteMembers: [{ ...input.remoteMembers[0], instanceId: hostId }] }, local, grants),
  ).toThrow();
});

it("forwards all mentions consistently in group publication and proof without accepting coercible inputs", async () => {
  const host = new Host();
  const broker = createWorkbenchBroker({ host, quit: vi.fn() });
  const intent = { groupId: "g", id: "message", text: "@所有人", mentions: ["all"] };
  try {
    for (const [channel, path] of [
      ["post-group-message", "/groups/g/messages"],
      ["group-message-proof", "/groups/g/messages/proof"],
    ]) {
      const call = (input: unknown) => Promise.resolve().then(() => broker.actions.get("workbench:" + channel)!(input));
      const { groupId: _groupId, ...body } = intent;
      await call(intent);
      expect(host.request).toHaveBeenLastCalledWith("POST", path, body);
      await call({ ...intent, mentionAll: true });
      expect(host.request).toHaveBeenLastCalledWith("POST", path, { ...body, mentionAll: true });
      const calls = host.request.mock.calls.length;
      for (const mentionAll of [false, "true", 1, null]) {
        await expect(call({ ...intent, mentionAll })).rejects.toMatchObject({ statusCode: 400 });
      }
      expect(host.request).toHaveBeenCalledTimes(calls);
    }
  } finally {
    broker.close();
  }
});

it("checks native session operations before fixed forwarding and does not replay an unconfirmed write", async () => {
  const host = new Host();
  const broker = createWorkbenchBroker({ host, quit: vi.fn() });
  const call = (input: unknown) => Promise.resolve().then(() => broker.actions.get("workbench:native-session")!(input));
  const target = {
    version: 1,
    deviceId: "00000000-0000-4000-8000-000000000001",
    instanceId: "00000000-0000-4000-8000-000000000002",
  };
  const request = {
    operation: "start",
    target,
    input: {
      engine: "codex",
      requestId: "request",
      directoryId: "00000000-0000-4000-8000-000000000003",
      projectId: null,
      input: "prompt",
    },
  };
  try {
    await expect(call({ request: { ...request, operation: "raw-rpc" } })).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      call({ request: { ...request, input: { ...request.input, path: "/arbitrary" } } }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(host.request).not.toHaveBeenCalled();
    host.request.mockResolvedValueOnce({
      operation: "start",
      identity: target,
      value: { requestId: "unrelated", state: "queued" },
    });
    await expect(
      call({
        hostId: "00000000-0000-4000-8000-000000000004",
        connectionId: "00000000-0000-4000-8000-000000000005",
        request,
      }),
    ).resolves.toMatchObject({
      state: "unknown",
    });
    expect(host.request).toHaveBeenCalledExactlyOnceWith(
      "POST",
      "/remote-hosts/00000000-0000-4000-8000-000000000004/runtime/native-sessions",
      {
        connectionId: "00000000-0000-4000-8000-000000000005",
        request,
      },
    );
  } finally {
    broker.close();
  }
});

it("opens only the current primary association's verified native workspace", async () => {
  const host = new Host();
  const state = vi.spyOn(host, "state");
  const open = vi.fn(async () => {});
  const broker = createWorkbenchBroker({ host, openSkillFolder: open, quit: vi.fn() });
  const action = broker.actions.get("workbench:open-native-session-directory")!;
  const id = "00000000-0000-4000-8000-000000000001";
  const identity = {
    version: 1,
    deviceId: "00000000-0000-4000-8000-000000000002",
    instanceId: "00000000-0000-4000-8000-000000000003",
  } as const;
  const { mkdtemp, realpath, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const temporary = await mkdtemp(join(tmpdir(), "native-folder-"));
  const cwd = await realpath(temporary);
  const source = { deviceId: identity.deviceId, engine: "codex", environmentId: "a".repeat(64) } as const;
  const entry = { ...source, id, cwd, nativeId: id, revision: 0, projectId: null };
  const scope = { conversationId: id, cwd, root: cwd, scopeId: "b".repeat(64) };
  try {
    await expect(action(id)).rejects.toMatchObject({ statusCode: 403 });
    expect(host.request).not.toHaveBeenCalled();
    state.mockReturnValue({
      status: "ready",
      ownership: "attached",
      browserControl: "native",
      instanceId: identity.instanceId,
    });
    await expect(action({ associationId: id, cwd })).rejects.toMatchObject({ statusCode: 400 });
    host.request
      .mockResolvedValueOnce(identity)
      .mockResolvedValueOnce({ identity, operation: "associations", value: { entries: [entry] } })
      .mockResolvedValueOnce({ identity, operation: "workspaceRead", value: { kind: "scope", result: scope } });
    await action(id);
    expect(host.request).toHaveBeenLastCalledWith("POST", "/native-sessions", {
      target: identity,
      operation: "workspaceRead",
      input: { associationId: id, source, read: { kind: "scope" } },
    });
    expect(open).toHaveBeenCalledExactlyOnceWith(cwd);
    host.request
      .mockResolvedValueOnce(identity)
      .mockResolvedValueOnce({ identity, operation: "associations", value: { entries: [entry] } })
      .mockResolvedValueOnce({
        identity,
        operation: "workspaceRead",
        value: { kind: "scope", result: { ...scope, cwd: tmpdir() } },
      });
    await expect(action(id)).rejects.toMatchObject({ statusCode: 409 });
    expect(open).toHaveBeenCalledTimes(1);
  } finally {
    broker.close();
    await rm(temporary, { recursive: true, force: true });
  }
});
