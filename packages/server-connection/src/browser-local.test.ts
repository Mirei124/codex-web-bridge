import { LocalBrowserFrames } from "./browser-local-frame.js";
import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, rm, readFile, chmod, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createConnection } from "node:net";
import { randomUUID, randomBytes } from "node:crypto";
import {
  createLocalBrowserEndpoint,
  connectLocalBrowserProvider,
  readLocalBrowserDescriptor,
  type LocalBrowserChannel,
  type LocalBrowserProviderClient,
  type LocalBrowserContext,
  type LocalBrowserAction,
} from "./browser-local.js";
import { IpcBrowserHost } from "../../../apps/server/src/runtime/browser/ipc-port.js";
import { BrowserIpcParent } from "../../../apps/desktop/src/browser/ipc-parent.js";
import type { DesktopBrowserHostPort } from "../../../apps/desktop/src/browser/host-controller.js";
import type { BrowserControlRequest, BrowserCommandRequest } from "@cwb/runtime-core";
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "cwb-local-test-")),
    runtimeInstanceId = randomUUID();
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  let host: IpcBrowserHost | undefined;
  const manual = vi.fn(async (_action: LocalBrowserAction, input: Record<string, unknown>) => ({ original: input }));
  const bind = vi.fn(async (channel: LocalBrowserChannel, context: LocalBrowserContext) => {
    const connected = await IpcBrowserHost.connect(channel, runtimeInstanceId);
    if (!connected || connected.instanceId !== context.hostInstanceId) throw Error("Wrong native host");
    context.assertCurrent();
    host = connected;
    return { providerGeneration: randomUUID(), manual, detach: () => connected.close() };
  });
  const endpoint = await createLocalBrowserEndpoint({ runtimeInstanceId, descriptorDirectory: root, bind });
  cleanup.push(() => endpoint.close());
  const clients: LocalBrowserProviderClient[] = [];
  cleanup.push(async () => {
    clients.forEach((client) => client.close());
    host?.dispose();
  });
  const connect = async (cleanupThrows = false) => {
    const instanceId = randomUUID(),
      applied = async (request: BrowserControlRequest) => ({
        ...request,
        state: "applied" as const,
        generation: request.generation ?? randomUUID(),
      });
    const source: DesktopBrowserHostPort = {
      instanceId,
      bind: vi.fn(),
      onDisconnected: () => () => {},
      grant: vi.fn(applied),
      fence: vi.fn(applied),
      finish: vi.fn(applied),
      inspect: vi.fn(applied),
      close: vi.fn(async () => {}),
      runCommand: vi.fn(async (request) => ({
        id: request.id,
        generation: request.generation,
        state: "applied",
        result: { kind: "json", data: { refs: {}, text: "中".repeat(250000) }, snapshotId: randomUUID() },
      })),
      inspectCommand: vi.fn(async (request) => ({ id: request.id, generation: request.generation, state: "unknown" })),
    };
    let channel!: LocalBrowserChannel, bound!: Record<string, unknown>;
    const client = await connectLocalBrowserProvider({
      descriptorPath: endpoint.descriptorPath,
      expectedRuntimeInstanceId: runtimeInstanceId,
      hostInstanceId: instanceId,
      prepare(value) {
        channel = value;
        value.frames.on("frame", (frame) => {
          if (frame?.type === "local.bound") bound = frame;
        });
        const parent = new BrowserIpcParent(value, source);
        return () => {
          parent.dispose();
          if (cleanupThrows) throw Error("consumer disposal fault");
        };
      },
    });
    clients.push(client);
    return {
      client,
      source,
      channel,
      get bound() {
        return bound;
      },
    };
  };
  return {
    endpoint,
    runtimeInstanceId,
    manual,
    bind,
    connect,
    get host() {
      return host!;
    },
  };
}
it("authenticates real UDS before installing native IPC, carries multibyte receipts and closes only the provider", async () => {
  const f = await fixture(),
    { client, source } = await f.connect();
  const descriptor = readLocalBrowserDescriptor(f.endpoint.descriptorPath, f.runtimeInstanceId);
  descriptor.key.fill(0);
  expect(await readFile(f.endpoint.descriptorPath, "utf8")).not.toContain("proof");
  expect(source.bind).toHaveBeenCalledWith(f.runtimeInstanceId);
  const request = {
    id: randomUUID(),
    kind: "grant" as const,
    agentId: "a",
    runtimeInstanceId: f.runtimeInstanceId,
    hostInstanceId: source.instanceId,
    owner: { leaseId: randomUUID(), executionId: "e", conversationId: "c", attempt: 1 },
  };
  const lease = await f.host.grant(request);
  const command: BrowserCommandRequest = {
    id: "read",
    agentId: "a",
    owner: request.owner,
    runtimeInstanceId: f.runtimeInstanceId,
    hostInstanceId: source.instanceId,
    generation: lease.generation!,
    command: { kind: "snapshot" },
  };
  const receipt = await f.host.runCommand(command);
  expect(JSON.stringify(receipt).length).toBeGreaterThan(250000);
  const input = { agentId: "a", id: "original-intent", expectedRevision: 1, expectedLeaseId: request.owner.leaseId };
  await expect(client.manual("takeover", input)).resolves.toEqual({ original: input });
  expect(f.manual).toHaveBeenCalledWith("takeover", input);
  f.endpoint.seal();
  await expect(
    client.manual("review", { agentId: "a", requestId: "after-seal", fingerprint: "a".repeat(64) }),
  ).rejects.toHaveProperty("statusCode", 409);
  expect(f.host.canCloseDisconnected).toBe(true);
  await f.host.close();
  expect(source.close).toHaveBeenCalled();
  client.close();
  const lost = vi.fn();
  client.onDisconnected(lost);
  expect(lost).toHaveBeenCalledOnce();
});
it("rejects private descriptor permissions, symlinks and mismatched runtime before prepare", async () => {
  const f = await fixture(),
    prepare = vi.fn();
  const options = {
    descriptorPath: f.endpoint.descriptorPath,
    expectedRuntimeInstanceId: f.runtimeInstanceId,
    hostInstanceId: randomUUID(),
    prepare,
  };
  await expect(connectLocalBrowserProvider({ ...options, expectedRuntimeInstanceId: randomUUID() })).rejects.toThrow();
  await chmod(options.descriptorPath, 0o644);
  await expect(connectLocalBrowserProvider(options)).rejects.toThrow();
  await chmod(options.descriptorPath, 0o600);
  const link = options.descriptorPath + ".link";
  await symlink(options.descriptorPath, link);
  await expect(connectLocalBrowserProvider({ ...options, descriptorPath: link })).rejects.toThrow();
  expect(prepare).not.toHaveBeenCalled();
  expect(f.bind).not.toHaveBeenCalled();
});
it("rejects oversized unauthenticated frames without a bind", async () => {
  const f = await fixture(),
    { descriptor, key } = readLocalBrowserDescriptor(f.endpoint.descriptorPath, f.runtimeInstanceId);
  key.fill(0);
  const socket = createConnection(descriptor.socketPath);
  const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
  socket.on("error", () => {});
  await new Promise<void>((resolve) => socket.once("connect", resolve));
  const header = Buffer.alloc(4);
  header.writeUInt32BE(16385);
  socket.write(header);
  await closed;
  expect(f.bind).not.toHaveBeenCalled();
});
it.each(["extra", "duplicate", "direction"])(
  "rejects authenticated raw %s frames before any repeated dispatch",
  async (kind) => {
    const f = await fixture(),
      c = await f.connect();
    const input = { agentId: "a", requestId: "original", fingerprint: "a".repeat(64) };
    if (kind === "duplicate") await c.client.manual("review", input);
    const count = f.manual.mock.calls.length;
    const closed = new Promise<void>((resolve) => c.client.onDisconnected(resolve));
    if (kind === "direction")
      c.channel.frames.send({
        type: "local.browser",
        message: { type: "cwb.browser.hello", version: 1, runtimeInstanceId: f.runtimeInstanceId },
      });
    else
      c.channel.frames.send({
        type: "local.rpc",
        id: kind === "duplicate" ? 1 : 2,
        action: "review",
        input: kind === "extra" ? { ...input, secret: "forbidden" } : input,
        sessionId: c.bound.sessionId,
        providerGeneration: c.client.providerGeneration,
      });
    await closed;
    expect(f.manual).toHaveBeenCalledTimes(count);
  },
);
it("confirms detach before publishing a late-disconnect notification", async () => {
  const f = await fixture(),
    c = await f.connect();
  let detachedAtLoss = false;
  c.client.onDisconnected(() => {
    detachedAtLoss = c.client.detached;
  });
  await c.client.detach();
  await vi.waitFor(() => expect(detachedAtLoss).toBe(true));
  expect(c.source.close).toHaveBeenCalledOnce();
});

it("requires both sides to prove the independent bootstrap key before prepare or bind", async () => {
  const f = await fixture(),
    { descriptor, key } = readLocalBrowserDescriptor(f.endpoint.descriptorPath, f.runtimeInstanceId);
  key.fill(0);
  const original = await readFile(descriptor.credentialFile);
  const prepare = vi.fn();
  try {
    await writeFile(descriptor.credentialFile, randomBytes(32).toString("base64url"), { mode: 0o600 });
    await expect(
      connectLocalBrowserProvider({
        descriptorPath: f.endpoint.descriptorPath,
        expectedRuntimeInstanceId: f.runtimeInstanceId,
        hostInstanceId: randomUUID(),
        prepare,
      }),
    ).rejects.toThrow();
    expect(prepare).not.toHaveBeenCalled();
  } finally {
    await writeFile(descriptor.credentialFile, original);
  }
  const socket = createConnection(descriptor.socketPath),
    frames = new LocalBrowserFrames(socket);
  const closed = new Promise<void>((resolve) => frames.once("disconnect", resolve));
  frames.on("frame", () => frames.send({ type: "local.proof", proof: "a".repeat(43) }));
  socket.once("connect", () =>
    frames.send({
      type: "local.hello",
      version: 1,
      runtimeInstanceId: f.runtimeInstanceId,
      hostInstanceId: randomUUID(),
      clientNonce: randomBytes(32).toString("base64url"),
    }),
  );
  await closed;
  expect(f.bind).not.toHaveBeenCalled();
});
it("rejects pending requests and notifies listeners even when consumer listener disposal throws", async () => {
  const f = await fixture(),
    c = await f.connect(true);
  let release!: (value: { original: Record<string, unknown> }) => void;
  f.manual.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  const pending = c.client.manual("review", { agentId: "a", requestId: "review", fingerprint: "a".repeat(64) });
  const rejected = expect(pending).rejects.toThrow("disconnected");
  await vi.waitFor(() => expect(f.manual).toHaveBeenCalledOnce());
  const lost = vi.fn();
  c.client.onDisconnected(lost);
  c.client.close();
  await rejected;
  expect(lost).toHaveBeenCalledOnce();
  release({ original: {} });
  await f.endpoint.drain();
});
