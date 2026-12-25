import { afterEach, expect, it, vi } from "vitest";
import * as serverPackage from "@cwb/server-connection/server-package";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, writeFile, chmod, rm, readFile, lstat, open, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { LocalServerManager } from "./manager.js";
import { LocalServerLedger } from "./ledger.js";
import { localCliStatus } from "./service-command.js";
import type { LocalServerOperation } from "@cwb/desktop-contracts";
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, open: vi.fn(fs.open) };
});
const roots: string[] = [];
afterEach(async () => {
  vi.mocked(open).mockReset();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

it("reports a just-persisted install as active only in the submitting manager", async () => {
  const { root, source } = await fixture();
  const manager = new LocalServerManager(root);
  const reopened = new LocalServerManager(root);
  const selection = await manager.selectPackage(source, "frame");
  const preview = await manager.previewInstall(selection.selectionId, "frame");
  const request = { requestId: preview.requestId, previewId: preview.previewId };
  const intentOpened = Promise.withResolvers<void>();
  const outcomeOpened = Promise.withResolvers<void>();
  const releaseIntent = Promise.withResolvers<void>();
  const releaseOutcome = Promise.withResolvers<void>();
  const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  vi.mocked(open).mockImplementation(async (...args) => {
    const handle = await fs.open(...args);
    if (args[2] !== 0o600 || typeof args[0] !== "string") return handle;
    if (args[0].endsWith(`${request.requestId}.intent.json`)) {
      intentOpened.resolve();
      await releaseIntent.promise;
    } else if (args[0].endsWith(`${request.requestId}.outcome.json`)) {
      outcomeOpened.resolve();
      await releaseOutcome.promise;
    }
    return handle;
  });
  const submission = manager.install(request, "frame");
  const receipts = async () => {
    const [receipt, list, otherReceipt, otherList] = await Promise.all([
      manager.receipt(request.requestId),
      manager.operations("install"),
      reopened.receipt(request.requestId),
      reopened.operations("install"),
    ]);
    return [receipt, list.operations[0], otherReceipt, otherList.operations[0]];
  };
  await intentOpened.promise;
  const throughIntent = receipts();
  releaseIntent.resolve();
  const accepted = await submission;
  const intentViews = await throughIntent;
  await outcomeOpened.promise;
  const throughOutcome = receipts();
  releaseOutcome.resolve();
  const outcomes = await throughOutcome;

  const interrupted = { ...accepted, state: "unknown", reason: "interrupted" };
  expect(intentViews).toEqual([accepted, accepted, interrupted, interrupted]);
  expect(outcomes).toEqual(
    Array(4).fill(expect.objectContaining({ requestId: request.requestId, state: "confirmed" })),
  );
});
const sha = (value: Buffer) => createHash("sha256").update(value).digest("hex");
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "cwb-lm-"));
  roots.push(root);
  const source = join(root, "source");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(source, { mode: 0o700 });
  const binary = Buffer.alloc(140000);
  binary.write("\x7fELF", 0, "binary");
  binary[4] = 2;
  binary[5] = 1;
  binary.writeUInt16LE(62, 18);
  const files = new Map([
    ["cwb-server", binary],
    ["README.txt", Buffer.from("original readme")],
    ["THIRD_PARTY_NOTICES.txt", Buffer.from("original notices")],
    ["SHA256SUMS", Buffer.from(`${sha(binary)}  cwb-server\n`)],
  ]);
  files.set(
    "manifest.json",
    Buffer.from(
      JSON.stringify({
        formatVersion: 1,
        product: "cwb-server",
        target: "linux-x64",
        distribution: "single-executable",
        buildId: "a".repeat(64),
        binarySha256: sha(binary),
        artifacts: [...files].map(([name, bytes]) => ({
          name,
          bytes: bytes.length,
          sha256: sha(bytes),
          mode: name === "cwb-server" ? "755" : "644",
        })),
      }),
    ),
  );
  for (const [name, bytes] of files) {
    await writeFile(join(source, name), bytes);
    await chmod(join(source, name), name === "cwb-server" ? 0o755 : 0o644);
  }
  return { root, source, files };
}
async function settled(manager: LocalServerManager, id: string) {
  for (let count = 0; count < 200; count++) {
    const value = await manager.receipt(id);
    if (value?.state !== "sending") return value!;
    await new Promise((done) => setTimeout(done, 5));
  }
  throw Error("Operation did not finish");
}
async function install(manager: LocalServerManager, source: string) {
  const selected = await manager.selectPackage(source, "frame"),
    preview = await manager.previewInstall(selected.selectionId, "frame");
  await manager.install({ requestId: preview.requestId, previewId: preview.previewId }, "frame");
  expect((await settled(manager, preview.requestId)).state).toBe("confirmed");
  return preview;
}
const instanceId = randomUUID();
const ready = {
  protocolVersion: 1,
  phase: "ready",
  role: "primary",
  instanceId,
  pid: 100,
  address: "http://127.0.0.1:12345",
  cron: "running",
  healthy: true,
  browserBindingDescriptorPath: "/private/never-render",
  bind: "0.0.0.0",
};
const reply = (operation: string, status: unknown) =>
  JSON.stringify({ protocolVersion: 1, operation, ok: true, status });
it("copies five original files without executing them, persists receipts and refuses replay", async () => {
  const f = await fixture(),
    runner = vi.fn(),
    manager = new LocalServerManager(f.root, { runner });
  expect((await manager.detect()).installations).toEqual([]);
  const preview = await install(manager, f.source);
  for (const [name, bytes] of f.files) expect(await readFile(join(preview.directory, name))).toEqual(bytes);
  expect((await lstat(preview.directory)).mode & 0o777).toBe(0o700);
  expect(runner).not.toHaveBeenCalled();
  expect((await new LocalServerManager(f.root).receipt(preview.requestId))?.state).toBe("confirmed");
  await expect(
    manager.install({ requestId: preview.requestId, previewId: preview.previewId }, "frame"),
  ).rejects.toMatchObject({ statusCode: 409 });
  await manager.sealAndDrain();
});
it("invalidates frame grants, rejects changed source before creating destination and preserves existing targets", async () => {
  const f = await fixture(),
    manager = new LocalServerManager(f.root);
  const selected = await manager.selectPackage(f.source, "a");
  await expect(manager.previewInstall(selected.selectionId, "b")).rejects.toMatchObject({ statusCode: 409 });
  manager.revoke("a");
  await expect(manager.previewInstall(selected.selectionId, "a")).rejects.toMatchObject({ statusCode: 409 });
  const fresh = await manager.selectPackage(f.source, "a"),
    preview = await manager.previewInstall(fresh.selectionId, "a");
  await writeFile(join(f.source, "README.txt"), "changed");
  await expect(
    manager.install({ requestId: preview.requestId, previewId: preview.previewId }, "a"),
  ).rejects.toMatchObject({ statusCode: 409 });
  expect(await manager.receipt(preview.requestId)).toBeNull();
  await expect(lstat(preview.directory)).rejects.toMatchObject({ code: "ENOENT" });
});
it("uses fixed primary CLI, fences original stop identity, and drops private status metadata", async () => {
  const f = await fixture();
  let running = false;
  const runner = vi.fn(async (_executable: string, args: readonly string[]) => {
    if (args[1] === "status") return reply("status", running ? ready : { phase: "stopped", cron: "suspended" });
    if (args[1] === "start") {
      running = true;
      return reply("start", ready);
    }
    running = false;
    return reply("stop", { ...ready, phase: "stopped", cron: "suspended", healthy: false });
  });
  const manager = new LocalServerManager(f.root, { runner }),
    installed = await install(manager, f.source);
  const start = await manager.command({ requestId: randomUUID(), installId: installed.requestId, action: "start" });
  const started = await settled(manager, start.requestId);
  expect(started.state).toBe("confirmed");
  expect(started.status?.instanceId).toBe(instanceId);
  expect(JSON.stringify(started)).not.toContain("never-render");
  expect(runner.mock.calls.find(([, args]) => args[1] === "start")?.[1]).toEqual([
    "service",
    "start",
    "--data-dir",
    manager.dataDirectory,
    "--role",
    "primary",
    "--token-file",
    join(manager.dataDirectory, "token"),
    "--port",
    "0",
  ]);
  await expect(
    manager.command({ requestId: randomUUID(), installId: installed.requestId, action: "start" }),
  ).rejects.toMatchObject({ statusCode: 409 });
  await expect(
    manager.command({
      requestId: randomUUID(),
      installId: installed.requestId,
      action: "stop",
      expectedInstanceId: randomUUID(),
    }),
  ).rejects.toMatchObject({ statusCode: 409 });
  await manager.status(installed.requestId);
  const stop = await manager.command({
    requestId: randomUUID(),
    installId: installed.requestId,
    action: "stop",
    expectedInstanceId: instanceId,
  });
  expect((await settled(manager, stop.requestId)).state).toBe("confirmed");
  expect(runner.mock.calls.at(-1)?.[1]).toEqual([
    "service",
    "stop",
    "--data-dir",
    manager.dataDirectory,
    "--role",
    "primary",
    "--instance-id",
    instanceId,
  ]);
  await manager.sealAndDrain();
});
it("keeps failed CLI results unknown across reopen and never replays them", async () => {
  const f = await fixture();
  const runner = vi.fn(async (_path: string, args: readonly string[]) => {
    if (args[1] === "status") return reply("status", { phase: "stopped", cron: "suspended" });
    throw Error("secret-raw-CLI-diagnostic");
  });
  const manager = new LocalServerManager(f.root, { runner }),
    installed = await install(manager, f.source),
    requestId = randomUUID();
  await manager.command({ requestId, installId: installed.requestId, action: "start" });
  const outcome = await settled(manager, requestId);
  expect(outcome).toMatchObject({ state: "unknown", reason: "command-unconfirmed" });
  expect(JSON.stringify(outcome)).not.toContain("secret-raw");
  const reopened = new LocalServerManager(f.root, { runner });
  expect(await reopened.receipt(requestId)).toEqual(outcome);
  const before = runner.mock.calls.length;
  await expect(reopened.command({ requestId, installId: installed.requestId, action: "start" })).rejects.toMatchObject({
    statusCode: 409,
  });
  expect(runner).toHaveBeenCalledTimes(before);
});
it("holds one operation and drains it before sealing, without stopping an independent service", async () => {
  const f = await fixture();
  const verificationEntered = Promise.withResolvers<void>();
  const allowVerification = Promise.withResolvers<void>();
  const runnerEntered = Promise.withResolvers<void>();
  const commandResult = Promise.withResolvers<string>();
  const runner = vi.fn(async (_path: string, args: readonly string[]) => {
    if (args[1] !== "start") return reply("status", { phase: "stopped", cron: "suspended" });
    runnerEntered.resolve();
    return commandResult.promise;
  });
  const manager = new LocalServerManager(f.root, { runner }),
    installed = await install(manager, f.source);
  const verify = serverPackage.assertServerPackageUnchanged;
  const delayedVerification = vi
    .spyOn(serverPackage, "assertServerPackageUnchanged")
    .mockImplementationOnce(async (source) => {
      verificationEntered.resolve();
      await allowVerification.promise;
      await verify(source);
    });
  const start = () => manager.command({ requestId: randomUUID(), installId: installed.requestId, action: "start" });
  const started = await start();
  await verificationEntered.promise;
  await expect(start()).rejects.toMatchObject({ statusCode: 409 });
  let drained = false;
  const closing = manager.sealAndDrain().then(() => (drained = true));
  try {
    await expect(start()).rejects.toMatchObject({ statusCode: 503 });
    expect(drained).toBe(false);
    expect(runner.mock.calls.some(([, args]) => args[1] === "start")).toBe(false);
    allowVerification.resolve();
    await runnerEntered.promise;
    expect(drained).toBe(false);
  } finally {
    allowVerification.resolve();
    commandResult.resolve(reply("start", ready));
    delayedVerification.mockRestore();
    await closing;
  }
  expect((await manager.receipt(started.requestId))?.state).toBe("confirmed");
  expect(runner.mock.calls.some(([, args]) => args[1] === "stop")).toBe(false);
});
it("preserves interrupted intents, rejects tampered outcomes and non-private ledger files", async () => {
  const f = await fixture(),
    ledger = new LocalServerLedger(join(f.root, "ledger")),
    requestId = randomUUID();
  const record: LocalServerOperation = {
    requestId,
    installId: randomUUID(),
    action: "start",
    state: "sending",
    createdAt: new Date().toISOString(),
  };
  await ledger.begin(record);
  expect(await ledger.get(requestId)).toMatchObject({ state: "unknown", reason: "interrupted" });
  await expect(ledger.finish({ ...record, installId: randomUUID(), state: "confirmed" })).rejects.toThrow();
  await chmod(join(f.root, "ledger", "service", `${requestId}.intent.json`), 0o644);
  await expect(ledger.get(requestId)).rejects.toThrow();
});
it("refuses workers, malformed stopped receipts and extra response fields", () => {
  for (const bad of [
    { ...ready, role: "worker" },
    { phase: "stopped", cron: "suspended", instanceId: "" },
    { ...ready, token: "secret" },
    { ...ready, address: "http://example.test" },
  ])
    expect(() => localCliStatus(reply("status", bad), "status")).toThrow();
  expect(localCliStatus(reply("status", ready), "status")).not.toHaveProperty("browserBindingDescriptorPath");
});
it("preserves an unknown start while allowing a new explicit status-bound stop of the fixed profile", async () => {
  const f = await fixture();
  let running = false;
  const runner = vi.fn(async (_path: string, args: readonly string[]) => {
    if (args[1] === "status") return reply("status", running ? ready : { phase: "stopped", cron: "suspended" });
    if (args[1] === "start") {
      running = true;
      throw Error("ACK lost after start");
    }
    running = false;
    return reply("stop", { ...ready, phase: "stopped", cron: "suspended", healthy: false });
  });
  const manager = new LocalServerManager(f.root, { runner }),
    installed = await install(manager, f.source);
  const start = await manager.command({ requestId: randomUUID(), installId: installed.requestId, action: "start" });
  expect((await settled(manager, start.requestId)).state).toBe("unknown");
  await expect(
    manager.command({
      requestId: randomUUID(),
      installId: installed.requestId,
      action: "stop",
      expectedInstanceId: instanceId,
    }),
  ).rejects.toMatchObject({ statusCode: 409 });
  expect((await manager.status(installed.requestId)).instanceId).toBe(instanceId);
  const stop = await manager.command({
    requestId: randomUUID(),
    installId: installed.requestId,
    action: "stop",
    expectedInstanceId: instanceId,
  });
  expect((await settled(manager, stop.requestId)).state).toBe("confirmed");
  expect((await manager.receipt(start.requestId))?.state).toBe("unknown");
});
it("never executes a corrupted install, rejects symlink roots and unsupported platforms", async () => {
  const f = await fixture(),
    runner = vi.fn(),
    manager = new LocalServerManager(f.root, { runner }),
    installed = await install(manager, f.source);
  await writeFile(join(installed.directory, "cwb-server"), "bad");
  await expect(manager.status(installed.requestId)).rejects.toThrow();
  expect(runner).not.toHaveBeenCalled();
  const alias = join(f.root, "alias");
  await symlink(f.root, alias);
  await expect(new LocalServerLedger(join(alias, "ledger")).get(randomUUID())).rejects.toThrow();
  await expect(
    new LocalServerManager(f.root, { platform: "darwin", architecture: "arm64" }).selectPackage(f.source, "a"),
  ).rejects.toMatchObject({ statusCode: 422 });
});

it("drains outstanding status children even when outcome persistence fails and can recover after cancelled quit", async () => {
  const f = await fixture();
  let startDone!: (value: string) => void, statusDone!: (value: string) => void, entered!: () => void;
  const statusEntered = new Promise<void>((done) => (entered = done));
  let statusCalls = 0;
  const runner = vi.fn(async (_path: string, args: readonly string[]) => {
    if (args[1] === "start") return new Promise<string>((done) => (startDone = done));
    if (++statusCalls === 1) return reply("status", { phase: "stopped", cron: "suspended" });
    entered();
    return new Promise<string>((done) => (statusDone = done));
  });
  const manager = new LocalServerManager(f.root, { runner }),
    installed = await install(manager, f.source);
  vi.spyOn(manager.ledger, "finish").mockRejectedValue(Error("private-fs-diagnostic"));
  const operation = await manager.command({ requestId: randomUUID(), installId: installed.requestId, action: "start" });
  const reading = manager.status(installed.requestId);
  await statusEntered;
  let finished = false;
  const closing = manager.sealAndDrain().catch((error: Error) => {
    finished = true;
    return error;
  });
  startDone(reply("start", ready));
  await new Promise((done) => setTimeout(done, 10));
  expect(finished).toBe(false);
  statusDone(reply("status", ready));
  await reading;
  const error = await closing;
  expect(error?.message).toContain("收尾回执未确认");
  expect(error?.message).not.toContain("private-fs");
  expect((await manager.receipt(operation.requestId))?.state).toBe("unknown");
  expect(() => manager.resumeAfterCancelledQuit()).not.toThrow();
  await expect(manager.selectPackage(f.source, "new-frame")).resolves.toHaveProperty("selectionId");
});

it("reports executable symlinks for Node and the engines without treating them as Server binaries", async () => {
  const path = await mkdtemp(join(tmpdir(), "cwb-lm-programs-"));
  roots.push(path);
  const program = join(path, "program");
  await writeFile(program, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  try {
    for (const name of ["node", "codex", "cwb-server"]) await symlink(program, join(path, name));
    await symlink(join(path, "missing"), join(path, "claude"));
    vi.stubEnv("PATH", path);
    const manager = new LocalServerManager(join(path, "data"), { platform: "darwin" });
    expect((await manager.detect()).programs).toEqual({ node: join(path, "node"), codex: join(path, "codex") });
    const linux = new LocalServerManager(join(path, "data"), { platform: "linux" });
    expect((await linux.detect()).programs).toEqual({});
  } finally {
    vi.unstubAllEnvs();
  }
});
