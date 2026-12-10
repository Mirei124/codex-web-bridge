import Fastify from "fastify";
import { registerRemoteApi } from "./api.js";
import { afterEach, it, expect, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { SshConnection, CommandResult } from "@cwb/remote-runtime";
import { HostKeyError } from "./host-key.js";
import { RemoteHostService } from "./service.js";
import { RemoteHostStore } from "./store.js";
import { RemoteError, type RemoteHostInput } from "./types.js";
const fp = "SHA256:" + "a".repeat(43),
  roots: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true });
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
async function setup(single = false) {
  const root = await mkdtemp(join(tmpdir(), "cwb-remotes-"));
  roots.push(root);
  const host: RemoteHostInput = {
    id: randomUUID(),
    name: "设备",
    hostname: "127.0.0.1",
    apiOrigin: "http://api.example.test:12345",
    remotePort: 12345,
    port: 22,
    username: "fixture",
    authentication: "password",
    ...(single
      ? { launch: { kind: "single-executable", executable: "/standalone literal $(false)" } }
      : { node: "/node with spaces", serverEntry: "/entry literal $(false)" }),
    dataDir: "/private/data",
    tokenFile: "/private/token",
  };
  const context = {
    current: undefined as string | undefined,
    startCalls: 0,
    stopCalls: 0,
    connectCalls: 0,
    failStart: false,
    failStop: false,
    role: "worker" as string | undefined,
    apiOrigin: host.apiOrigin as string | undefined,
    stoppedStatus: undefined as Record<string, unknown> | undefined,
    loseSsh: undefined as (() => void) | undefined,
    commands: [] as string[][],
    programs: [] as string[],
    hold: undefined as ReturnType<typeof deferred<void>> | undefined,
    started: deferred<void>(),
  };
  class FakeSsh {
    listeners = new Set<() => void>();
    onDisconnect(fn: () => void) {
      this.listeners.add(fn);
      return () => {
        this.listeners.delete(fn);
      };
    }
    async connect() {
      context.connectCalls++;
      context.loseSsh = () => {
        for (const listener of this.listeners) listener();
      };
    }
    async disconnect() {}
    destroyTransport() {}
    async execute(program: string, args: string[]): Promise<CommandResult> {
      context.commands.push(args);
      context.programs.push(program);
      const op = args[single ? 1 : 2];
      if (op === "credential-read")
        return {
          stdout: JSON.stringify({
            protocolVersion: 1,
            ok: true,
            operation: op,
            role: "worker",
            instanceId: context.current,
            token: "fixture-private-token".repeat(2),
          }),
          stderr: "",
          code: 0,
        };
      if (op === "start") {
        context.startCalls++;
        context.current = randomUUID();
        context.started.resolve();
        if (context.hold) await context.hold.promise;
        if (context.failStart) {
          context.current = undefined;
          throw new Error("lost start receipt");
        }
      }
      if (op === "stop") {
        context.stopCalls++;
        context.current = undefined;
        if (context.failStop) throw new Error("lost stop receipt");
      }
      const instance = op === "stop" ? args.at(-1) : context.current;
      const status = instance
        ? {
            instanceId: instance,
            pid: 1,
            phase: op === "stop" ? "stopped" : "ready",
            healthy: op !== "stop",
            cron: "suspended",
            role: context.role,
            address: "http://127.0.0.1:12345",
            bind: "0.0.0.0",
            publicOrigin: context.apiOrigin,
          }
        : (context.stoppedStatus ?? { phase: "stopped", cron: "suspended" });
      return { stdout: JSON.stringify({ protocolVersion: 1, operation: op, ok: true, status }), stderr: "", code: 0 };
    }
  }
  const verify = vi.fn(async (_host: Record<string, unknown>, accept: boolean) => {
    if (!accept) throw new HostKeyError("HOST_KEY_UNKNOWN", "confirm", false, { fingerprint: fp });
    return { fingerprint: fp };
  });
  const manager = new RemoteHostService(root, {
    hostVerifier: verify,
    sshFactory: () => new FakeSsh() as unknown as SshConnection,
  });
  const preview = await manager.preview(host);
  await manager.confirm(preview.previewId, fp);
  return { root, host, manager, context, verify };
}
it("keeps preview secret-free, binds confirmation to its scanned configuration, and rejects an option-like hostname", async () => {
  const { manager, host, verify, root } = await setup();
  expect(verify.mock.calls[0][0]).toEqual(host);
  await expect(manager.preview({ ...host, id: randomUUID(), password: "must-not-cache" })).rejects.toMatchObject({
    statusCode: 400,
  });
  await expect(manager.preview({ ...host, id: randomUUID(), hostname: "-oProxyCommand" })).rejects.toMatchObject({
    statusCode: 400,
  });
  const preview = await manager.preview({ ...host, id: randomUUID() });
  await expect(manager.confirm(preview.previewId, "SHA256:" + "b".repeat(43))).rejects.toMatchObject({
    statusCode: 409,
  });
  verify.mockRejectedValueOnce(new HostKeyError("HOST_KEY_CHANGED", "changed", false));
  await expect(manager.confirm(preview.previewId, fp)).rejects.toMatchObject({ statusCode: 409 });
  expect(manager.list()).toHaveLength(1);
  expect(await readFile(join(root, "hosts.json"), "utf8")).not.toContain("must-not-cache");
  await manager.sealAndStop();
});
it("does not send SSH after intent persistence fails and keeps fixed operation IDs non-replayable", async () => {
  const { manager, host, context } = await setup(),
    operationId = randomUUID(),
    begin = vi.spyOn(manager.store, "begin");
  begin.mockImplementationOnce(() => {
    throw new RemoteError("disk write unknown", 503);
  });
  await expect(
    manager.lifecycle(host.id, "start", { operationId, expectedRevision: 1, password: "fixture-password" }),
  ).rejects.toMatchObject({ statusCode: 503 });
  expect(context.connectCalls).toBe(0);
  expect(context.startCalls).toBe(0);
  begin.mockRestore();
  const first = await manager.lifecycle(host.id, "start", {
    operationId,
    expectedRevision: 1,
    password: "fixture-password",
  });
  expect(first.operation.state).toBe("accepted");
  expect(
    (
      await manager.lifecycle(host.id, "start", {
        operationId,
        expectedRevision: 1,
        password: "different-unused-password",
      })
    ).operation,
  ).toEqual(first.operation);
  expect(context.startCalls).toBe(1);
  await expect(
    manager.lifecycle(host.id, "stop", {
      operationId,
      expectedRevision: 1,
      instanceId: first.operation.runtime!.instanceId,
    }),
  ).rejects.toMatchObject({ statusCode: 409 });
  await manager.sealAndStop();
  expect(context.stopCalls).toBe(1);
});
it("seals before awaiting a deferred start, then stops the late-owned instance before shutdown succeeds", async () => {
  const { manager, host, context } = await setup();
  context.hold = deferred<void>();
  const starting = manager.lifecycle(host.id, "start", {
    operationId: randomUUID(),
    expectedRevision: 1,
    password: "fixture-password",
  });
  await context.started.promise;
  let closed = false;
  const closing = manager.sealAndStop().then(() => {
    closed = true;
  });
  await Promise.resolve();
  expect(closed).toBe(false);
  await expect(manager.preview({ ...host, id: randomUUID() })).rejects.toMatchObject({ statusCode: 503 });
  context.hold.resolve();
  expect((await starting).operation.state).toBe("accepted");
  await closing;
  expect(context.stopCalls).toBe(1);
  expect(manager.state(host.id).phase).toBe("stopped");
});
it("keeps an unknown start as an exit guard until authoritative stopped status is explicitly read, without rewriting its journal", async () => {
  const { manager, host, context } = await setup();
  context.failStart = true;
  const operationId = randomUUID(),
    result = await manager.lifecycle(host.id, "start", {
      operationId,
      expectedRevision: 1,
      password: "fixture-password",
    });
  expect(result.operation.state).toBe("unknown");
  await expect(manager.sealAndStop()).rejects.toMatchObject({ statusCode: 503 });
  expect((await manager.connect(host.id, "fixture-password")).phase).toBe("stopped");
  await manager.sealAndStop();
  expect(manager.operations(host.id)[0].state).toBe("unknown");
  expect((await manager.lifecycle(host.id, "start", { operationId, expectedRevision: 1 })).operation.state).toBe(
    "unknown",
  );
  expect(context.startCalls).toBe(1);
});
it("never replays an unknown stop, even after a later stopped status observation", async () => {
  const { manager, host, context, root } = await setup();
  const started = await manager.lifecycle(host.id, "start", {
    operationId: randomUUID(),
    expectedRevision: 1,
    password: "fixture-password",
  });
  context.failStop = true;
  const operationId = randomUUID(),
    input = { operationId, expectedRevision: 1, instanceId: started.operation.runtime!.instanceId };
  expect((await manager.lifecycle(host.id, "stop", input)).operation.state).toBe("unknown");
  expect((await manager.lifecycle(host.id, "stop", input)).operation.state).toBe("unknown");
  const reviewed = await manager.reviewStop(host.id, operationId, input.instanceId);
  expect(reviewed).toMatchObject({ operation: { operationId, state: "unknown" }, observation: "unknown" });
  expect(context.stopCalls).toBe(1);
  expect((await manager.connect(host.id, "fixture-password")).phase).toBe("stopped");
  expect(manager.operations(host.id).find((op) => op.operationId === operationId)?.state).toBe("unknown");
  expect(await readFile(join(root, "hosts.json"), "utf8")).not.toContain("fixture-password");
  await manager.sealAndStop();
});
it("recovers sending intents as unknown and preserves intent identity without credentials", async () => {
  const { manager, host, root } = await setup();
  const operationId = randomUUID();
  manager.store.begin({ operationId, hostId: host.id, hostRevision: 1, type: "start" });
  const reopened = new RemoteHostStore(root);
  expect(reopened.operations(host.id)[0]).toMatchObject({ operationId, state: "unknown" });
  expect(reopened.begin({ operationId, hostId: host.id, hostRevision: 1, type: "start" }).fresh).toBe(false);
  await manager.sealAndStop();
});

it("persists offline-exit evidence before releasing transport and restores it without auto-connecting", async () => {
  const { manager, host, context, root } = await setup();
  await manager.lifecycle(host.id, "start", {
    operationId: randomUUID(),
    expectedRevision: 1,
    password: "fixture-password",
  });
  await manager.detachForExit();
  expect(manager.state(host.id).review).toMatchObject({
    needsReview: true,
    instanceId: context.current,
    cronPause: "unconfirmed",
    reason: "offline-exit",
  });
  expect(context.stopCalls).toBe(0);
  const factory = vi.fn(),
    reopened = new RemoteHostService(root, { sshFactory: factory });
  expect(reopened.state(host.id)).toMatchObject({ phase: "disconnected", review: { needsReview: true } });
  expect(factory).not.toHaveBeenCalled();
  const disk = await readFile(join(root, "hosts.json"), "utf8");
  expect(disk).not.toContain("fixture-password");
});
it("retains owned targets when offline-exit evidence cannot be persisted", async () => {
  const { manager, host, context } = await setup();
  await manager.lifecycle(host.id, "start", {
    operationId: randomUUID(),
    expectedRevision: 1,
    password: "fixture-password",
  });
  const failure = vi.spyOn(manager.store, "recordReviews").mockImplementation(() => {
    throw new RemoteError("disk full", 503);
  });
  await expect(manager.detachForExit()).rejects.toMatchObject({ statusCode: 503 });
  failure.mockRestore();
  await manager.sealAndStop();
  expect(context.stopCalls).toBe(1);
});

it("refuses primary, unknown or missing live roles before ownership, token reads, start or stop", async () => {
  for (const role of ["primary", undefined, "unexpected"]) {
    const { manager, host, context } = await setup();
    context.current = randomUUID();
    context.role = role;
    const original = context.current;
    await expect(manager.connect(host.id, "fixture-password")).rejects.toThrow();
    const attempted = await manager.lifecycle(host.id, "start", {
      operationId: randomUUID(),
      expectedRevision: 1,
      password: "fixture-password",
    });
    expect(attempted.operation.state).toBe("rejected");
    const stopped = await manager.lifecycle(host.id, "stop", {
      operationId: randomUUID(),
      expectedRevision: 1,
      instanceId: original,
      password: "fixture-password",
    });
    expect(stopped.operation.state).toBe("rejected");
    await manager.sealAndStop();
    expect(context.current).toBe(original);
    expect(context.startCalls).toBe(0);
    expect(context.stopCalls).toBe(0);
    expect(
      context.commands.every(
        (args) => args[2] === "status" && args.includes("--role") && args[args.indexOf("--role") + 1] === "worker",
      ),
    ).toBe(true);
  }
});

it("rejects malformed no-instance receipts before worker start ownership or dispatch", async () => {
  for (const stoppedStatus of [
    { phase: "stopped", cron: "suspended", instanceId: "" },
    { phase: "stopped", cron: "suspended", role: "worker" },
    { phase: "stopped", cron: "running" },
  ]) {
    const { manager, host, context } = await setup();
    context.stoppedStatus = stoppedStatus;
    const result = await manager.lifecycle(host.id, "start", {
      operationId: randomUUID(),
      expectedRevision: 1,
      password: "fixture-password",
    });
    expect(result.operation.state).toBe("rejected");
    await manager.sealAndStop();
    expect(context.startCalls).toBe(0);
    expect(context.stopCalls).toBe(0);
    expect(context.commands.every((args) => args[2] === "status")).toBe(true);
  }
});

it("requires an explicit API origin and fixed port before SSH, and rejects legacy metadata without modifying it", async () => {
  const { manager, host, context, root } = await setup();
  for (const patch of [
    { apiOrigin: undefined },
    { apiOrigin: "http://0.0.0.0:12345" },
    { apiOrigin: "https://api.example.test/path" },
    { remotePort: 0 },
    { remotePort: undefined },
  ])
    await expect(manager.preview({ ...host, ...patch })).rejects.toMatchObject({ statusCode: 400 });
  expect(context.commands).toEqual([]);
  const path = join(root, "hosts.json");
  const legacy = JSON.parse(await readFile(path, "utf8"));
  delete legacy.hosts[0].apiOrigin;
  const bytes = JSON.stringify(legacy);
  await writeFile(path, bytes, { mode: 0o600 });
  expect(() => new RemoteHostStore(root).hosts()).toThrow("API origin");
  expect(await readFile(path, "utf8")).toBe(bytes);
});
it("rejects mismatched or missing live public origins before token reads or lifecycle ownership", async () => {
  for (const apiOrigin of [undefined, "https://other.example.test"]) {
    const { manager, host, context } = await setup();
    context.current = randomUUID();
    context.apiOrigin = apiOrigin;
    await expect(manager.connect(host.id, "private-password")).rejects.toMatchObject({ statusCode: 409 });
    expect(context.commands).toHaveLength(1);
    expect(context.commands[0][2]).toBe("status");
    await manager.sealAndStop();
    expect(context.stopCalls).toBe(0);
  }
});

it("starts and stops the explicit literal standalone program with the same worker and instance fences", async () => {
  const { manager, host, context } = await setup(true);
  const started = await manager.lifecycle(host.id, "start", {
    operationId: randomUUID(),
    expectedRevision: 1,
    password: "private",
  });
  expect(started.operation.state).toBe("accepted");
  const instanceId = started.operation.runtime!.instanceId;
  await manager.lifecycle(host.id, "stop", {
    operationId: randomUUID(),
    expectedRevision: 1,
    instanceId,
    password: "private",
  });
  expect(context.programs.every((program) => program === "/standalone literal $(false)")).toBe(true);
  expect(
    context.commands.every((args) => args[0] === "service" && args.includes("worker") && !args.includes("-e")),
  ).toBe(true);
  expect(context.commands.find((args) => args[1] === "stop")).toContain(instanceId);
  await manager.sealAndStop();
});
it("rejects nested launch extras and mixed startup fields before host-key scanning or persistence", async () => {
  const { manager, host, verify } = await setup();
  const { node, serverEntry, ...base } = host;
  const calls = verify.mock.calls.length;
  for (const value of [
    { ...host, launch: { kind: "single-executable", executable: "/binary" } },
    { ...base, launch: { kind: "single-executable", executable: "/binary", args: ["evil"] } },
    { ...base, launch: { kind: "single-executable", executable: "relative" } },
    { ...base, launch: { kind: "node-script", executable: "/binary" } },
    { ...base, launch: { kind: "single-executable" } },
  ])
    await expect(manager.preview(value)).rejects.toMatchObject({ statusCode: 400 });
  expect(verify).toHaveBeenCalledTimes(calls);
  await manager.sealAndStop();
});

it("rejects unknown nested launch fields through the actual preview route without stripping or scanning", async () => {
  const { manager, host, verify } = await setup(),
    app = Fastify();
  registerRemoteApi(app, manager, randomUUID());
  const { node, serverEntry, ...base } = host,
    calls = verify.mock.calls.length;
  try {
    for (const payload of [
      { ...base, launch: { kind: "single-executable", executable: "/binary", unknown: true } },
      { ...host, launch: { kind: "single-executable", executable: "/binary" } },
    ]) {
      const response = await app.inject({ method: "POST", url: "/remote-hosts/preview", payload });
      expect(response.statusCode).toBe(400);
    }
    expect(verify).toHaveBeenCalledTimes(calls);
  } finally {
    await app.close();
    await manager.sealAndStop();
  }
});

it("requires a Worker business identity despite valid SSH status, revalidates without starting, and clears stale attached SSH", async () => {
  const { root, host, manager, context } = await setup();
  const original = randomUUID();
  context.current = original;
  let role = "primary",
    instanceId = original;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(
        url.endsWith("/connection/identity")
          ? { protocolVersion: 1, role, instanceId }
          : {
              instanceId,
              healthy: true,
              closing: false,
              sequence: 0,
              agents: [],
              engines: [],
              conversations: [],
              executions: [],
              pending: [],
              steering: [],
            },
      ),
    ),
  );
  const corrected = "http://corrected.example.test";
  await expect(manager.connect(host.id, "test-memory-secret", corrected)).rejects.toMatchObject({ statusCode: 409 });
  expect(manager.state(host.id)).toMatchObject({ phase: "unknown", sshPhase: "connected" });
  role = "worker";
  await expect(manager.connect(host.id, undefined, corrected)).resolves.toMatchObject({ phase: "connected" });
  expect(manager.store.host(host.id)).toMatchObject({ apiOrigin: host.apiOrigin, businessOrigin: corrected });
  expect(context.startCalls).toBe(0);
  expect(await readFile(join(root, "hosts.json"), "utf8")).not.toContain("test-memory-secret");
  await expect(new RemoteHostService(root).connect(host.id, undefined, corrected)).rejects.toMatchObject({
    statusCode: 400,
  });
  const directId = randomUUID();
  const input = { hostId: directId, apiOrigin: corrected, token: "fixture-direct-token".repeat(2) };
  await manager.connectDirect(input);
  const preview = await manager.preview({ ...host, id: directId });
  instanceId = randomUUID();
  context.current = instanceId;
  await expect(manager.confirm(preview.previewId, fp)).rejects.toMatchObject({ statusCode: 409 });
  expect(manager.store.host(directId)).not.toHaveProperty("ssh");
  instanceId = original;
  context.current = original;
  const same = await manager.preview({ ...host, id: directId });
  await expect(manager.confirm(same.previewId, fp)).resolves.toMatchObject({
    id: directId,
    instanceId: original,
    ssh: { id: directId },
  });
  instanceId = randomUUID();
  await manager.connectDirect({ ...input, confirmInstanceId: instanceId });
  expect(manager.store.host(directId)).not.toHaveProperty("ssh");
  await expect(
    manager.lifecycle(directId, "stop", { operationId: randomUUID(), expectedRevision: 1, instanceId: original }),
  ).rejects.toMatchObject({ statusCode: 409 });
  expect(context.stopCalls).toBe(0);
});

it("pins a managed Worker across reconnects and accepts only the explicitly confirmed new instance", async () => {
  const { host, manager, context, root } = await setup();
  const original = randomUUID(),
    replacement = randomUUID();
  context.current = original;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(
        url.endsWith("/connection/identity")
          ? { protocolVersion: 1, role: "worker", instanceId: context.current }
          : {
              instanceId: context.current,
              healthy: true,
              closing: false,
              sequence: 0,
              agents: [],
              engines: [],
              projects: [],
              conversations: [],
              executions: [],
              pending: [],
              steering: [],
            },
      ),
    ),
  );
  expect(await manager.connect(host.id, "fixture-password", host.apiOrigin)).toMatchObject({
    phase: "connected",
    sshPhase: "connected",
    runtime: { instanceId: original },
  });
  expect(new RemoteHostStore(root).boundInstance(host.id)).toBe(original);
  context.current = replacement;
  const credentialsBefore = context.commands.filter((command) => command.includes("credential-read")).length;
  await expect(manager.connect(host.id, undefined, host.apiOrigin)).rejects.toMatchObject({ statusCode: 409 });
  expect(manager.state(host.id)).toMatchObject({ phase: "unknown", candidateInstanceId: replacement });
  expect(context.commands.filter((command) => command.includes("credential-read"))).toHaveLength(credentialsBefore);
  await expect(manager.connect(host.id, undefined, host.apiOrigin, randomUUID())).rejects.toMatchObject({
    statusCode: 409,
  });
  expect(new RemoteHostStore(root).boundInstance(host.id)).toBe(original);
  expect(await manager.connect(host.id, undefined, host.apiOrigin, replacement)).toMatchObject({
    phase: "connected",
    runtime: { instanceId: replacement },
  });
  expect(new RemoteHostStore(root).boundInstance(host.id)).toBe(replacement);
  await expect(manager.runtimeSnapshot(host.id, original)).rejects.toMatchObject({ statusCode: 409 });
  context.loseSsh?.();
  expect(manager.state(host.id)).toMatchObject({ phase: "connected", sshPhase: "unknown" });
  expect(await manager.runtimeSnapshot(host.id, replacement)).toMatchObject({ instanceId: replacement });
});
