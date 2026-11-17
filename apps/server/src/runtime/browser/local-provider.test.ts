import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, rm, lstat, chmod, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import {
  connectLocalBrowserProvider,
  readLocalBrowserDescriptor,
  type LocalBrowserProviderClient,
} from "@cwb/server-connection/browser-local";
import { ServerConnection } from "@cwb/server-connection";
import { isBrowserIpc, type BrowserIpcMessage } from "@cwb/runtime-core";
import { startRuntime } from "../bootstrap.js";
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "cwb-bind-runtime-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  await chmod(root, 0o755);
  const runtime = await startRuntime(
    { dataDir: root, tokenFile: join(root, "token"), port: 0 },
    { cron: false, localBrowserProvider: true, startGroupCoordinator: false },
  );
  cleanup.push(() => runtime.stop());
  const connection = new ServerConnection({
    origin: runtime.address,
    token: (await readFile(join(root, "token"), "utf8")).trim(),
  });
  const identity = await connection.connect();
  cleanup.push(async () => connection.close());
  let client: LocalBrowserProviderClient | undefined;
  let releaseClose: (() => void) | undefined,
    closeStarted = false,
    cleaning = false;
  const hostInstanceId = randomUUID();
  const bind = async (holdClose = false) => {
    client = await connectLocalBrowserProvider({
      descriptorPath: runtime.browserBindingDescriptorPath!,
      expectedRuntimeInstanceId: identity.instanceId,
      hostInstanceId,
      prepare(channel) {
        const message = (value: unknown) => {
          if (!isBrowserIpc(value)) return;
          let result: BrowserIpcMessage | undefined;
          if (value.type === "cwb.browser.hello")
            result = {
              type: "cwb.browser.ready",
              version: 1,
              runtimeInstanceId: identity.instanceId,
              hostInstanceId,
              available: true,
            };
          if (value.type === "cwb.browser.request") {
            const reply = () =>
              channel.send(
                {
                  type: "cwb.browser.result",
                  version: 1,
                  runtimeInstanceId: identity.instanceId,
                  hostInstanceId,
                  id: value.id,
                  ok: true,
                  ...(value.request
                    ? {
                        receipt: {
                          ...value.request,
                          state: "applied",
                          ...("owner" in value.request ? { generation: value.request.generation ?? randomUUID() } : {}),
                        },
                      }
                    : {}),
                },
                () => {},
              );
            if (value.method === "close" && holdClose && !cleaning) {
              closeStarted = true;
              releaseClose = reply;
            } else reply();
          }
          if (result) channel.send(result, () => {});
        };
        channel.on("message", message);
        return () => channel.removeListener("message", message);
      },
    });
    return client;
  };
  // Stop the runtime before closing its provider transport; missing close ACK is never a cleanup success.
  cleanup.push(async () => {
    cleaning = true;
    releaseClose?.();
    await runtime.stop();
    client?.close();
  });
  return {
    root,
    runtime,
    connection,
    identity,
    bind,
    get closeStarted() {
      return closeStarted;
    },
    release() {
      releaseClose?.();
    },
  };
}
it("publishes only private local metadata without changing a foreground user's existing directory mode", async () => {
  const f = await fixture();
  expect((await lstat(f.root)).mode & 0o777).toBe(0o755);
  expect((await lstat(join(f.root, "browser-bindings"))).mode & 0o777).toBe(0o700);
  expect((await lstat(f.runtime.browserBindingDescriptorPath!)).mode & 0o777).toBe(0o600);
  const descriptor = readLocalBrowserDescriptor(f.runtime.browserBindingDescriptorPath!, f.identity.instanceId);
  expect(descriptor.key).toHaveLength(32);
  descriptor.key.fill(0);
  for (const path of ["/health", "/snapshot", "/connection/identity"])
    expect(JSON.stringify(await f.connection.call("GET", path))).not.toContain(f.runtime.browserBindingDescriptorPath!);
  const client = await f.bind();
  expect(client.providerGeneration).toBe(f.runtime.service.browsers.providers.generation);
  await expect(
    f.connection.call("POST", "/browsers/agents/a/takeovers", {
      id: "take",
      expectedRevision: 1,
      expectedLeaseId: "lease",
    }),
  ).rejects.toHaveProperty("statusCode", 403);
  await client.detach();
  expect(f.runtime.service.browsers.acceptsContinuations).toBe(false);
});
it("keeps original IPC alive for close ACK while sealed, and closes transport and DB only afterwards", async () => {
  const f = await fixture(),
    client = await f.bind(true);
  const descriptor = readLocalBrowserDescriptor(f.runtime.browserBindingDescriptorPath!, f.identity.instanceId);
  descriptor.key.fill(0);
  let stopped = false;
  const stop = f.runtime.stop().then(() => {
    stopped = true;
  });
  await vi.waitFor(() => expect(f.closeStarted).toBe(true));
  expect(stopped).toBe(false);
  await expect(
    client.manual("review", { agentId: "a", requestId: "review", fingerprint: "a".repeat(64) }),
  ).rejects.toHaveProperty("statusCode", 409);
  expect((await f.connection.call<{ closing: boolean }>("GET", "/snapshot")).closing).toBe(true);
  f.release();
  await stop;
  await expect(lstat(descriptor.descriptor.socketPath)).rejects.toHaveProperty("code", "ENOENT");
  await expect(lstat(f.runtime.browserBindingDescriptorPath!)).rejects.toHaveProperty("code", "ENOENT");
});
it("does not enable local binding for worker startup or accept worker endpoint publication", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-worker-bind-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  await expect(
    startRuntime(
      { dataDir: root, tokenFile: join(root, "token"), port: 0 },
      { groupCoordinator: false, localBrowserProvider: true },
    ),
  ).rejects.toThrow("independent primary");
  const worker = await startRuntime(
    { dataDir: root, tokenFile: join(root, "token"), port: 0 },
    { groupCoordinator: false, cron: false },
  );
  cleanup.push(() => worker.stop());
  expect(worker.browserBindingDescriptorPath).toBeUndefined();
});

it("rejects a nonprivate existing binding directory without changing its permissions or leaving a runtime lock", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-bind-mode-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "browser-bindings");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(directory, { mode: 0o755 });
  await chmod(directory, 0o755);
  await expect(
    startRuntime(
      { dataDir: root, tokenFile: join(root, "token"), port: 0 },
      { cron: false, localBrowserProvider: true },
    ),
  ).rejects.toThrow("private directory");
  expect((await lstat(directory)).mode & 0o777).toBe(0o755);
  await expect(lstat(join(root, "runtime.lock"))).rejects.toHaveProperty("code", "ENOENT");
});
