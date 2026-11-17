import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RuntimeHost, type RuntimeHostOptions } from "./runtime-host.js";
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function fixture(mode = "normal", options: Partial<RuntimeHostOptions> = {}) {
  const directory = await mkdtemp(join(tmpdir(), `cwb-desktop-${mode}-`));
  const host = new RuntimeHost({
    nodeExecutable: process.execPath,
    serverEntry: fileURLToPath(new URL("../test/fixtures/runtime.mjs", import.meta.url)),
    dataDirectory: directory,
    tokenFile: join(directory, "token"),
    startupTimeoutMs: 500,
    stopTimeoutMs: 1000,
    ...options,
  });
  cleanup.push(async () => {
    await host.stop();
    await rm(directory, { recursive: true, force: true });
  });
  return { host, directory };
}
describe("owned external-Node service", () => {
  it("maps worker atomic first-message, defaults CAS and title CAS to fixed HTTP routes", async () => {
    const { host, directory } = await fixture();
    await host.start();
    const target = {
        hostId: "12345678-1234-4234-8234-123456789abc",
        instanceId: "12345678-1234-4234-8234-123456789abd",
      },
      requestId = "12345678-1234-4234-8234-123456789abe",
      selectionId = "12345678-1234-4234-8234-123456789abf";
    await host.remoteWorkbenchPreferences(target);
    await host.remoteConversationStartReceipt({ ...target, requestId });
    await host.startRemoteConversation({
      ...target,
      requestId,
      id: requestId,
      conversationId: "c",
      executionId: "e",
      input: "first",
      selectionId,
    });
    await host.saveRemoteWorkbenchPreferences({
      ...target,
      requestId,
      selectionId,
      expectedRevision: 2,
      defaultAgentId: "a",
      onboardingHandled: true,
    });
    await host.renameRemoteConversation({
      ...target,
      requestId,
      conversationId: "c",
      expectedRevision: 3,
      title: "manual",
    });
    const requests = JSON.parse(await readFile(join(directory, "requests.json"), "utf8")).filter((r: { url: string }) =>
      r.url.includes("/runtime/"),
    );
    expect(requests).toHaveLength(5);
    expect(requests[0]).toMatchObject({
      method: "GET",
      url: `/remote-hosts/${target.hostId}/runtime/workbench-preferences?instanceId=${target.instanceId}`,
    });
    expect(requests[0].body).toBeUndefined();
    expect(requests[1].url).toBe(
      `/remote-hosts/${target.hostId}/runtime/conversation-starts/${requestId}?instanceId=${target.instanceId}`,
    );
    expect(requests[1].body).toBeUndefined();
    expect(requests[2]).toMatchObject({
      method: "POST",
      url: `/remote-hosts/${target.hostId}/runtime/conversation-starts`,
      body: {
        instanceId: target.instanceId,
        requestId,
        id: requestId,
        conversationId: "c",
        executionId: "e",
        input: "first",
        selectionId,
      },
    });
    expect(requests[3].body).toEqual({
      instanceId: target.instanceId,
      requestId,
      selectionId,
      expectedRevision: 2,
      defaultAgentId: "a",
      onboardingHandled: true,
    });
    expect(requests[4]).toMatchObject({
      method: "POST",
      url: `/remote-hosts/${target.hostId}/runtime/conversations/c/title`,
      body: { instanceId: target.instanceId, requestId, expectedRevision: 3, title: "manual" },
    });
  });
  it("maps remote Project intents and original receipts to fixed routes without accepting raw cwd", async () => {
    const { host, directory } = await fixture();
    await host.start();
    const target = {
        hostId: "12345678-1234-4234-8234-123456789abc",
        instanceId: "12345678-1234-4234-8234-123456789abd",
      },
      requestId = "12345678-1234-4234-8234-123456789abe",
      selectionId = "12345678-1234-4234-8234-123456789abf";
    await host.remoteProjects(target);
    await host.remoteProject({ ...target, projectId: "p" });
    await host.remoteProjectOperation({ ...target, requestId });
    await host.createRemoteProject({ ...target, requestId, project: { id: "p", name: "Project", selectionId } });
    await host.updateRemoteProject({
      ...target,
      requestId,
      projectId: "p",
      patch: { expectedRevision: 1, archived: true },
    });
    const requests = JSON.parse(await readFile(join(directory, "requests.json"), "utf8")).filter((r: { url: string }) =>
      r.url.includes("/runtime/projects"),
    );
    expect(requests).toHaveLength(5);
    expect(requests[2].url).toContain(`/projects/operations/${requestId}?instanceId=${target.instanceId}`);
    expect(requests[3]).toMatchObject({
      method: "POST",
      body: { instanceId: target.instanceId, requestId, project: { id: "p", name: "Project", selectionId } },
    });
    expect(requests[4]).toMatchObject({
      method: "POST",
      body: { instanceId: target.instanceId, requestId, patch: { expectedRevision: 1, archived: true } },
    });
  });

  it("uses fixed local/remote workspace URLs and encodes literal filenames without sending mutation bodies", async () => {
    const { host, directory } = await fixture();
    await host.start();
    const input = { conversationId: "c", scopeId: "a".repeat(64) },
      path = "-literal\tline\n &?#.txt",
      remote = { hostId: "12345678-1234-4234-8234-123456789abc", instanceId: "12345678-1234-4234-8234-123456789abd" };
    await host.workspaceScope({ conversationId: "c" });
    await host.workspaceFile({ ...input, path });
    await host.workspaceGitDiff({ ...input, path, kind: "working", remote });
    await host.workspaceTree({ ...input, path: "nested", cursor: "opaque/+?", remote });
    const requests = JSON.parse(await readFile(join(directory, "requests.json"), "utf8")).filter(
      (request: { url: string }) => request.url.includes("/workspaces/"),
    );
    expect(requests).toHaveLength(4);
    expect(
      requests.every(
        (request: { method: string; body: unknown }) => request.method === "GET" && request.body === undefined,
      ),
    ).toBe(true);
    const file = new URL(requests[1].url, "http://localhost");
    expect(file.pathname).toBe("/workspaces/c/file");
    expect(file.searchParams.get("path")).toBe(path);
    const diff = new URL(requests[2].url, "http://localhost");
    expect(diff.pathname).toBe(`/remote-hosts/${remote.hostId}/runtime/workspaces/c/git/diff`);
    expect(diff.searchParams.get("instanceId")).toBe(remote.instanceId);
    expect(diff.searchParams.get("path")).toBe(path);
  });

  it("routes resource mutations only to fixed endpoints while preserving private omission and exact Agent revisions", async () => {
    const { host, directory } = await fixture();
    await host.start();
    const id = "12345678-1234-4234-8234-123456789abc";
    await host.updateMcpResource({ id, expectedRevision: 2, name: "MCP", headers: { Authorization: null } });
    await host.updateSkillResource({ id, expectedRevision: 1, name: "Rename" });
    await host.selectAgentResources({ agentId: "a", expectedRevision: 3, resourceIds: [id] });
    await host.skillSource(id);
    await host.deleteSkillResource(id);
    const requests = JSON.parse(await readFile(join(directory, "requests.json"), "utf8"));
    expect(requests.find((request: { url: string }) => request.url === `/resources/mcp/${id}/edit`)).toMatchObject({
      method: "POST",
      body: { expectedRevision: 2, name: "MCP", headers: { Authorization: null } },
    });
    expect(requests.find((request: { url: string }) => request.url === `/resources/skills/${id}/edit`).body).toEqual({
      expectedRevision: 1,
      name: "Rename",
    });
    expect(requests.find((request: { url: string }) => request.url === "/agents/a/resources").body).toEqual({
      expectedRevision: 3,
      resourceIds: [id],
    });
    expect(requests.find((request: { url: string }) => request.url === `/resources/skills/${id}/source`)).toMatchObject(
      { method: "GET" },
    );
    expect(
      requests.find(
        (request: { url: string; method: string }) =>
          request.url === `/resources/skills/${id}` && request.method === "DELETE",
      ).body,
    ).toBeUndefined();
  });
  it("starts over process IPC and relays only application state/events", async () => {
    const { host } = await fixture();
    const events = vi.fn();
    host.on("runtime-event", events);
    await host.start();
    expect(host.state()).toMatchObject({
      status: "ready",
      ownership: "owned",
      instanceId: "11111111-1111-4111-8111-111111111111",
    });
    expect(await host.snapshot()).toMatchObject({ healthy: true, sequence: 7 });
    await vi.waitFor(() => expect(events).toHaveBeenCalled());
    expect(events.mock.calls[0][0].sequence).toBe(8);
    expect(JSON.stringify(host.state())).not.toContain("fixture-token");
    await host.stop();
  });
  it("propagates a shutdown rejection immediately and permits retry without killing the process", async () => {
    const { host } = await fixture("reject-stop");
    await host.start();
    await expect(host.stop()).rejects.toThrow("服务无法确认");
    expect(await host.snapshot()).toMatchObject({ healthy: true });
    await host.stop();
  });
  it("confirms startup rollback terminates the newly owned child", async () => {
    const { host, directory } = await fixture("slow-start");
    await expect(host.start()).rejects.toThrow("启动超时");
    const pid = Number(await readFile(join(directory, "owned.pid"), "utf8"));
    expect(() => process.kill(pid, 0)).toThrow();
    expect(host.state().status).toBe("failed");
  });
  it("reports invalid system-Node configuration rather than remaining in starting state", async () => {
    const host = new RuntimeHost({
      nodeExecutable: "node",
      serverEntry: "/missing",
      dataDirectory: "/tmp",
      tokenFile: "/tmp/no-token",
    });
    await expect(host.start()).rejects.toThrow("CWB_NODE_EXECUTABLE");
    expect(host.state().status).toBe("failed");
  });
});

it("forwards explicit engine paths independently and keeps engine selection out of private HTTP bodies", async () => {
  const { host, directory } = await fixture("dual-engine", { claudeExecutable: "/tmp/owned-claude" });
  await host.start();
  const args = JSON.parse(await readFile(join(directory, "launch.json"), "utf8"));
  expect(args).toContain("--claude");
  expect(args).toContain("/tmp/owned-claude");
  expect(args).not.toContain("--codex");
  const id = "abcdef12-1234-4123-8123-abcdef123456";
  await host.createEngineConfiguration({
    id,
    engine: "claude",
    name: "fixture",
    model: "claude-sonnet-4-6",
    baseUrl: "https://provider.example",
    authentication: { kind: "api-key", key: "fixture-key" },
  });
  await host.updateEngineConfiguration({
    id,
    engine: "claude",
    expectedRevision: 1,
    name: "edited",
    model: "claude-opus-4-6",
  });
  await host.deleteEngineConfiguration({ id, engine: "claude" });
  const requests = JSON.parse(await readFile(join(directory, "requests.json"), "utf8"));
  expect(
    requests.find(
      (value: { url: string; method: string }) =>
        value.url === "/engine-configurations/claude" && value.method === "POST",
    ).body,
  ).not.toHaveProperty("engine");
  const edit = requests.find(
    (value: { url: string; method: string }) =>
      value.url === `/engine-configurations/claude/${id}` && value.method === "POST",
  );
  expect(edit.body).not.toHaveProperty("baseUrl");
  expect(edit.body).not.toHaveProperty("authentication");
  expect(
    requests.some(
      (value: { url: string; method: string }) =>
        value.method === "DELETE" && value.url === `/engine-configurations/claude/${id}`,
    ),
  ).toBe(true);
});
it("rejects explicitly empty or relative engine settings before spawning the service", async () => {
  for (const options of [
    { claudeExecutable: "" },
    { claudeExecutable: "claude" },
    { codexExecutable: "" },
    { codexExecutable: "codex" },
  ]) {
    const { host, directory } = await fixture("invalid-engine", options);
    await expect(host.start()).rejects.toThrow("EXECUTABLE");
    expect(host.state().status).toBe("failed");
    await expect(readFile(join(directory, "owned.pid"))).rejects.toThrow();
  }
});

it("keeps remote instance and fixed operation IDs in named HTTP requests without a generic remote URL channel", async () => {
  const { host, directory } = await fixture();
  await host.start();
  const hostId = "12345678-1234-4234-8234-123456789abc",
    instanceId = "abcdef12-1234-4123-8123-abcdef123456",
    requestId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  await host.remoteDirectoryList({ hostId, instanceId, path: "/remote folder", cursor: "cursor" });
  await host.sendRemoteMessage({
    hostId,
    instanceId,
    requestId,
    execution: { id: "e", conversationId: "c", input: "remote input" },
  });
  await host.cancelRemoteExecution({ hostId, instanceId, requestId, executionId: "e" });
  await host.selectRemoteEngineConfiguration({
    hostId,
    instanceId,
    requestId,
    agentId: "agent",
    configurationId: null,
  });
  await host.disconnectRemoteHost(hostId);
  const requests = JSON.parse(await readFile(join(directory, "requests.json"), "utf8"));
  const dirs = requests.find((request: { url: string }) =>
      request.url.startsWith(`/remote-hosts/${hostId}/runtime/directories?`),
    ),
    query = new URL(dirs.url, "http://localhost").searchParams;
  expect(query.get("instanceId")).toBe(instanceId);
  expect(query.get("path")).toBe("/remote folder");
  expect(dirs.method).toBe("GET");
  expect(
    requests.find((request: { url: string }) => request.url === `/remote-hosts/${hostId}/runtime/executions`).body,
  ).toEqual({ instanceId, requestId, execution: { id: "e", conversationId: "c", input: "remote input" } });
  expect(
    requests.find((request: { url: string }) => request.url.endsWith("/runtime/executions/e/cancel")).body,
  ).toEqual({ instanceId, requestId });
  expect(
    requests.find((request: { url: string }) => request.url.endsWith("/runtime/agents/agent/engine-configuration"))
      .body,
  ).toEqual({ instanceId, requestId, configurationId: null });
  expect(requests.find((request: { url: string }) => request.url.endsWith("/disconnect")).body).toBeUndefined();
});

it("exposes recovery only for the owned server's typed remote-only stop failure and guards native detach", async () => {
  const { host, directory } = await fixture("remote-only-stop");
  await host.start();
  await expect(host.detachRemotesAndStop()).rejects.toThrow("本机执行停止尚未确认");
  await expect(host.stop()).rejects.toMatchObject({ remoteOnly: true });
  expect(host.state()).toMatchObject({ status: "failed", serviceOnline: true, remoteRecoveryOnly: true });
  expect(await host.snapshot()).toMatchObject({ healthy: true });
  await new Promise((resolve) => setTimeout(resolve, 800));
  expect(host.state()).toMatchObject({ status: "failed", serviceOnline: true, remoteRecoveryOnly: true });
  await host.detachRemotesAndStop();
  expect(JSON.parse(await readFile(join(directory, "detached.json"), "utf8"))).toEqual({
    type: "cwb.runtime.shutdown",
    detachRemotes: true,
  });
});
it("does not report a stopped child as successful exit while its owned browser cleanup is unconfirmed", async () => {
  const close = vi.fn().mockRejectedValueOnce(new Error("browser cleanup failed")).mockResolvedValue(undefined);
  const browserHost = {
    instanceId: "host",
    bind() {},
    onDisconnected: () => () => {},
    grant: vi.fn(),
    fence: vi.fn(),
    finish: vi.fn(),
    inspect: vi.fn(),
    close,
  };
  const { host } = await fixture("normal", { browserHost });
  await host.start();
  await expect(host.stop()).rejects.toThrow("browser cleanup failed");
  expect(host.state().remoteRecoveryOnly).not.toBe(true);
  await expect(host.detachRemotesAndStop()).rejects.toThrow("不能仅断开");
  await host.stop();
  expect(close).toHaveBeenCalledTimes(2);
});
it("settles fast browser cleanup failure together with delayed startup rollback, retaining retryable ownership", async () => {
  const close = vi
    .fn()
    .mockImplementationOnce(() => {
      throw Error("synchronous browser close failed");
    })
    .mockResolvedValue(undefined);
  const browserHost = {
    instanceId: "host",
    bind() {},
    onDisconnected: () => () => {},
    grant: vi.fn(),
    fence: vi.fn(),
    finish: vi.fn(),
    inspect: vi.fn(),
    close,
  };
  const { host, directory } = await fixture("slow-start", { browserHost });
  await expect(host.start()).rejects.toThrow("自有浏览器或服务资源");
  const pid = Number(await readFile(join(directory, "owned.pid"), "utf8"));
  expect(() => process.kill(pid, 0)).toThrow();
  expect(close).toHaveBeenCalledOnce();
  await host.stop();
  expect(close).toHaveBeenCalledTimes(2);
});

it("refuses an old child's runtime-ready before the private host handshake", async () => {
  const { host } = await fixture("no-browser-handshake");
  await expect(host.start()).rejects.toThrow("启动失败");
});
it("routes browser reads and persisted takeover/finish/reconcile only through fixed local service endpoints", async () => {
  const browserHost = {
    instanceId: "host",
    bind() {},
    onDisconnected: () => () => {},
    grant: vi.fn(),
    fence: vi.fn(),
    finish: vi.fn(),
    inspect: vi.fn(),
    close: vi.fn(async () => {}),
  };
  const { host, directory } = await fixture("normal", { browserHost });
  await host.start();
  await host.browserPages();
  await host.browserPage("a");
  await host.browserOperation("takeover");
  await host.takeOverBrowser({ agentId: "a", id: "takeover", expectedRevision: 2, expectedLeaseId: "lease" });
  await host.finishBrowser({ agentId: "a", takeoverId: "takeover", requestId: "finish", expectedRevision: 3 });
  await host.reconcileBrowser({ agentId: "a", id: "takeover" });
  const requests = JSON.parse(await readFile(join(directory, "requests.json"), "utf8"));
  expect(requests.find((r: any) => r.url === "/browsers/agents/a/takeovers")).toMatchObject({
    method: "POST",
    body: { id: "takeover", expectedRevision: 2, expectedLeaseId: "lease" },
  });
  expect(requests.find((r: any) => r.url === "/browsers/agents/a/takeovers/takeover/finish")).toMatchObject({
    method: "POST",
    body: { requestId: "finish", expectedRevision: 3 },
  });
  const reconcile = requests.find((r: any) => r.url === "/browsers/agents/a/operations/takeover/reconcile");
  expect(reconcile).toMatchObject({ method: "POST" });
  expect(reconcile.body).toBeUndefined();
  expect(
    requests
      .filter((r: any) => r.url.startsWith("/browsers"))
      .some((r: any) => r.body?.owner || r.body?.claim || r.body?.hostId),
  ).toBe(false);
});
it("keeps the owned IPC browser proof out of public state and clears it on host revocation and stop", async () => {
  const listeners = new Set<() => void>();
  const browserHost = {
    instanceId: "browser-host",
    bind() {},
    onDisconnected: (fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    grant: vi.fn(),
    fence: vi.fn(),
    finish: vi.fn(),
    inspect: vi.fn(),
    close: vi.fn(async () => {}),
  };
  const { host, directory } = await fixture("normal", { browserHost });
  await host.start();
  await host.takeOverBrowser({ agentId: "a", id: "take", expectedRevision: 1, expectedLeaseId: "lease" });
  const requests = JSON.parse(await readFile(join(directory, "requests.json"), "utf8"));
  expect(requests.filter((value: { localBrowserControl?: boolean }) => value.localBrowserControl)).toHaveLength(1);
  expect(JSON.stringify(host.state())).not.toContain("fixture_browser_control");
  for (const listener of listeners) listener();
  await expect(
    host.takeOverBrowser({ agentId: "a", id: "take2", expectedRevision: 1, expectedLeaseId: "lease" }),
  ).rejects.toMatchObject({ statusCode: 403 });
  expect(JSON.stringify(host)).not.toContain("fixture_browser_control");
  await host.stop();
  expect(JSON.stringify(host)).not.toContain("fixture_browser_control");
});
