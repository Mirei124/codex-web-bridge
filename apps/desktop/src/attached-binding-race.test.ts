import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import type { DesktopBrowserHostPort } from "./browser/host-controller.js";
const sdk = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock("@cwb/server-connection/browser-local", () => ({ connectLocalBrowserProvider: sdk.connect }));
import { RuntimeHost } from "./runtime-host.js";
const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
  vi.clearAllMocks();
});
it("rejects an explicit binding lost between final authentication ACK and disconnect subscription instead of reporting ready", async () => {
  const instanceId = randomUUID();
  const server = createServer((req, res) => {
    if (req.url?.startsWith("/events/stream")) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(": ready\n\n");
      return;
    }
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify(
        req.url === "/connection/identity" ? { protocolVersion: 1, instanceId, role: "primary" } : { sequence: 0 },
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanup.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const source = {
    instanceId: randomUUID(),
    bind: vi.fn(),
    revoke: vi.fn(),
    onDisconnected: () => () => {},
    close: vi.fn(async () => {}),
    grant: vi.fn(),
    fence: vi.fn(),
    finish: vi.fn(),
    inspect: vi.fn(),
  } satisfies DesktopBrowserHostPort;
  sdk.connect.mockImplementation(async (options) => {
    const channel = Object.assign(new EventEmitter(), {
      connected: true,
      send: vi.fn((_value, callback) => callback(null)),
    });
    const dispose = await options.prepare(channel);
    channel.emit("message", { type: "cwb.browser.hello", version: 1, runtimeInstanceId: instanceId });
    return {
      detached: false,
      onDisconnected(listener: () => void) {
        dispose();
        listener();
        return () => {};
      },
      detach: vi.fn(async () => {
        throw Error("lost transport");
      }),
      close: vi.fn(),
    };
  });
  const host = RuntimeHost.attach({
    origin: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    token: "private-test-token",
    localBrowserBinding: { descriptorPath: "/private/binding.json", browserHost: source },
  });
  cleanup.push(async () => {
    await host.stop().catch(() => {});
  });
  const states: string[] = [];
  host.on("state", (state) => states.push(state.status));
  await expect(host.start()).rejects.toThrow();
  expect(states).not.toContain("ready");
  expect(host.state()).toMatchObject({ status: "failed", browserControl: "readonly" });
  expect(source.close).toHaveBeenCalled();
  await expect(host.stop()).rejects.toMatchObject({ localClosed: true });
});
