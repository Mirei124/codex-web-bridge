import { describe, it, expect, afterEach, vi } from "vitest";
import { mkdtemp, rm, writeFile, chmod, lstat, readFile, symlink } from "node:fs/promises";
import { createConnection, createServer } from "node:net";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import {
  readServiceDiscovery,
  runManagedService,
  servicePaths,
  serviceCommand,
  serviceRequest,
  type Discovery,
} from "./service-daemon.js";
import { acquireRuntimeLock } from "./instance-lock.js";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "./service.js";
import { buildRuntimeApi } from "./api.js";
import { runtimeOptions } from "./bootstrap.js";
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "cwb-svc-"));
  roots.push(root);
  return root;
}
const identity = (pid = process.pid): Discovery => ({
  protocolVersion: 1,
  role: "worker",
  instanceId: randomUUID(),
  pid,
  address: "http://127.0.0.1:12345",
});
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
it("validates absolute managed paths, socket length and every explicit executable before lifecycle changes", async () => {
  expect(() => servicePaths("relative")).toThrow("absolute");
  expect(() => servicePaths("/" + "a".repeat(110))).toThrow("too long");
  await expect(runtimeOptions(["--data-dir", "relative", "--token-file", "/tmp/token"], true)).rejects.toThrow(
    "absolute",
  );
  await expect(
    runtimeOptions(["--data-dir", "/tmp/test", "--token-file", "/tmp/token", "--claude", "relative"], true),
  ).rejects.toThrow("absolute");
  await expect(
    runtimeOptions(
      ["--data-dir", "/tmp/test", "--token-file", "/tmp/token", "--codex", "/missing-fixture-codex"],
      true,
    ),
  ).rejects.toThrow();
});
it("does not call a missing discovery record stopped when a socket or foreground instance lock remains", async () => {
  const root = await setup();
  expect(await readServiceDiscovery(root)).toBeUndefined();
  await writeFile(join(root, "runtime.lock"), "fixture", { mode: 0o600 });
  await expect(readServiceDiscovery(root)).rejects.toThrow("incomplete");
});
it("rejects symlinked or publicly readable discovery rather than reading or modifying it", async () => {
  const root = await setup(),
    path = servicePaths(root).discovery,
    target = join(root, "target");
  await writeFile(target, JSON.stringify(identity()), { mode: 0o600 });
  await symlink(target, path);
  await expect(readServiceDiscovery(root)).rejects.toThrow("validated");
  await rm(path);
  await writeFile(path, JSON.stringify(identity()), { mode: 0o644 });
  await expect(readServiceDiscovery(root)).rejects.toThrow("validated");
  expect(await readFile(target, "utf8")).toContain("instanceId");
});
it("requires a full identity-matched stop receipt, never EOF or an accepted-only response", async () => {
  const root = await setup(),
    paths = servicePaths(root),
    record = identity();
  let response = "";
  const server = createServer((socket) => socket.once("data", () => socket.end(response)));
  await new Promise<void>((resolve) => server.listen(paths.socket, resolve));
  await chmod(paths.socket, 0o600);
  try {
    await expect(serviceRequest(root, record, "stop", 100)).rejects.toThrow("confirmed");
    response =
      JSON.stringify({
        protocolVersion: 1,
        instanceId: record.instanceId,
        ok: true,
        status: { ...record, phase: "stopping", cron: "suspended", healthy: true },
      }) + "\n";
    await expect(serviceRequest(root, record, "stop", 100)).rejects.toThrow("identity or protocol");
    response =
      JSON.stringify({
        protocolVersion: 1,
        instanceId: randomUUID(),
        ok: true,
        status: { ...record, phase: "stopped", cron: "suspended", healthy: false },
      }) + "\n";
    await expect(serviceRequest(root, record, "stop", 100)).rejects.toThrow("identity or protocol");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
it("bounds silent control peers and oversized responses", async () => {
  const root = await setup(),
    paths = servicePaths(root),
    record = identity();
  let huge = false;
  const server = createServer((socket) =>
    socket.once("data", () => {
      if (huge) socket.end("a".repeat(17000));
    }),
  );
  await new Promise<void>((resolve) => server.listen(paths.socket, resolve));
  await chmod(paths.socket, 0o600);
  try {
    await expect(serviceRequest(root, record, "status", 30)).rejects.toThrow("timed out");
    huge = true;
    await expect(serviceRequest(root, record, "status", 100)).rejects.toThrow("Invalid service control response");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
it("keeps the private control plane after a failed strict stop, rejects a wrong target, and permits explicit retry", async () => {
  const root = await setup(),
    record = identity(),
    stop = vi.fn().mockRejectedValueOnce(new Error("owned stop failed")).mockResolvedValue(undefined),
    boot = vi.fn(async () => ({
      address: record.address,
      service: {
        groups: { start() {} },
        health: () => ({ healthy: true }),
        cron: { start: vi.fn(), isReady: () => true },
      },
      stop,
    }));
  await runManagedService({ dataDir: root, tokenFile: join(root, "token"), port: 0 }, record.instanceId, { boot });
  expect(boot).toHaveBeenCalledWith(expect.anything(), false);
  const found = (await readServiceDiscovery(root))!;
  const output = vi.spyOn(console, "info").mockImplementation(() => {}),
    previousExit = process.exitCode;
  try {
    await serviceCommand(["stop", "--data-dir", root, "--instance-id", randomUUID()]);
    expect(output).toHaveBeenCalledWith(expect.stringContaining("INSTANCE_MISMATCH"));
    expect(stop).not.toHaveBeenCalled();
  } finally {
    output.mockRestore();
    process.exitCode = previousExit;
  }

  const malformed = createConnection(servicePaths(root).socket);
  malformed.on("error", () => {});
  malformed.end("null\n");
  await expect(acquireRuntimeLock(root, "runtime-service")).rejects.toThrow("already owns");
  expect((await lstat(servicePaths(root).socket)).mode & 0o777).toBe(0o600);
  expect((await lstat(servicePaths(root).discovery)).mode & 0o777).toBe(0o600);
  await expect(serviceRequest(root, { ...found, instanceId: randomUUID() }, "stop", 100)).rejects.toThrow(
    "identity or protocol",
  );
  expect(stop).not.toHaveBeenCalled();
  const failed = await serviceRequest(root, found, "stop", 100);
  expect(failed).toMatchObject({ ok: false, error: { code: "STOP_UNCONFIRMED" }, status: { phase: "stop_failed" } });
  expect(await readServiceDiscovery(root)).toEqual(found);
  expect((await serviceRequest(root, found, "status", 100)).status.phase).toBe("stop_failed");
  const partial = createConnection(servicePaths(root).socket);
  partial.on("error", () => {});
  partial.write("{");
  const result = await serviceRequest(root, found, "stop", 100);
  expect(result.status.phase).toBe("stopped");
  expect(stop).toHaveBeenCalledTimes(2);
  for (let i = 0; i < 30 && (await readServiceDiscovery(root).catch(() => true)); i++) await delay(10);
  expect(await readServiceDiscovery(root)).toBeUndefined();
  expect(partial.destroyed).toBe(true);
});

it("keeps read-only inspection available while the shutdown admission gate blocks new mutations", async () => {
  const root = await setup(),
    store = new RuntimeStorage(join(root, "runtime.sqlite")),
    service = new RuntimeService({
      store,
      agentDataDirectory: join(root, "agents"),
      knowledgeDirectory: join(root, "knowledge"),
    }),
    app = buildRuntimeApi({ service, token: "x".repeat(40), acceptsMutations: () => false });
  try {
    const headers = { authorization: "Bearer " + "x".repeat(40) };
    expect((await app.inject({ url: "/health", headers })).statusCode).toBe(200);
    expect(
      (await app.inject({ method: "POST", url: "/agents", headers, payload: { id: "a", engine: "codex" } })).statusCode,
    ).toBe(503);
    expect(store.agents()).toEqual([]);
  } finally {
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
  }
});

it("starts scheduling only after the owned control socket and discovery have been published", async () => {
  const root = await setup(),
    record = identity();
  let ready = false;
  const { readFileSync, lstatSync } = await import("node:fs");
  const start = vi.fn(() => {
    expect(JSON.parse(readFileSync(servicePaths(root).discovery, "utf8")).instanceId).toBe(record.instanceId);
    expect(lstatSync(servicePaths(root).socket).mode & 0o777).toBe(0o600);
    ready = true;
  });
  const boot = vi.fn(async () => ({
    address: record.address,
    service: { groups: { start() {} }, health: () => ({ healthy: true }), cron: { start, isReady: () => ready } },
    stop: async () => {
      ready = false;
    },
  }));
  const published = vi.fn();
  await runManagedService({ dataDir: root, tokenFile: join(root, "token"), port: 0 }, record.instanceId, {
    boot,
    ready: published,
  });
  expect(start).toHaveBeenCalledOnce();
  expect(published).toHaveBeenCalledWith(expect.objectContaining({ cron: "running" }));
  const discovered = (await readServiceDiscovery(root))!;
  expect((await serviceRequest(root, discovered, "status", 100)).status.cron).toBe("running");
  expect((await serviceRequest(root, discovered, "stop", 100)).status.cron).toBe("suspended");
  for (let i = 0; i < 30 && (await readServiceDiscovery(root).catch(() => true)); i++) await delay(10);
  expect(await readServiceDiscovery(root)).toBeUndefined();
});

it("keeps role immutable in control/discovery and rejects invalid role parameters before touching a running primary", async () => {
  const root = await setup(),
    instanceId = randomUUID(),
    stop = vi.fn(async () => {});
  await runManagedService({ dataDir: root, tokenFile: join(root, "token"), port: 0, role: "primary" }, instanceId, {
    boot: async (options) => {
      expect(options.role).toBe("primary");
      return {
        address: "http://127.0.0.1:12345",
        service: {
          groups: { start() {} },
          health: () => ({ healthy: true }),
          cron: { start() {}, isReady: () => true },
        },
        stop,
      };
    },
  });
  const record = (await readServiceDiscovery(root))!;
  expect(record.role).toBe("primary");
  await expect(serviceRequest(root, { ...record, role: "worker" }, "stop")).rejects.toThrow("identity or protocol");
  expect(stop).not.toHaveBeenCalled();
  for (const args of [
    ["stop", "--data-dir", root, "--role", "worker"],
    ["stop", "--data-dir", root, "--role", "invalid"],
    ["status", "--data-dir", root, "--role", "primary", "--role", "worker"],
    ["start", "--data-dir", root, "--token-file", join(root, "token"), "--role", "invalid"],
  ])
    await expect(serviceCommand(args)).rejects.toThrow();
  expect((await readServiceDiscovery(root))!).toEqual(record);
  expect(stop).not.toHaveBeenCalled();
  await expect(
    runtimeOptions(["--data-dir", root, "--token-file", join(root, "token"), "--role", "worker"]),
  ).rejects.toThrow();
  await serviceRequest(root, record, "stop");
  expect(stop).toHaveBeenCalledOnce();
});
