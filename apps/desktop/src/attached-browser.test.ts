import { createServer, type ServerResponse } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { createLocalBrowserEndpoint, type LocalBrowserChannel } from "@cwb/server-connection/browser-local";
import { IpcBrowserHost } from "../../server/src/runtime/browser/ipc-port.js";
import type { BrowserControlRequest } from "@cwb/runtime-core";
import { RuntimeHost, LocalBrowserDetachError } from "./runtime-host.js";
import type { DesktopBrowserHostPort } from "./browser/host-controller.js";
const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
});
async function fixture(pauseBinding = false) {
  let releaseBinding!: () => void;
  const bindingGate = new Promise<void>((resolve) => {
    releaseBinding = resolve;
  });
  const root = await mkdtemp(join(tmpdir(), "cwb-attached-browser-")),
    runtimeId = randomUUID();
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const requests: string[] = [],
    streams = new Set<ServerResponse>();
  const server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    if (req.url?.startsWith("/events/stream")) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(": ready\n\n");
      streams.add(res);
      res.on("close", () => streams.delete(res));
      return;
    }
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify(
        req.url === "/connection/identity"
          ? { protocolVersion: 1, instanceId: runtimeId, role: "primary" }
          : { sequence: 0, agents: [], conversations: [], executions: [], pending: [] },
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  cleanups.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  let native: IpcBrowserHost | undefined, channel: LocalBrowserChannel | undefined;
  const manual = vi.fn(async (action: string, input: Record<string, unknown>) => ({ action, input }));
  const detach = vi.fn(() => native!.close());
  const endpoint = await createLocalBrowserEndpoint({
    runtimeInstanceId: runtimeId,
    descriptorDirectory: root,
    bind: async (ch, context) => {
      channel = ch;
      native = await IpcBrowserHost.connect(ch, runtimeId);
      if (!native || native.instanceId !== context.hostInstanceId) throw Error("host mismatch");
      if (pauseBinding) await bindingGate;
      context.assertCurrent();
      return { providerGeneration: randomUUID(), manual, detach };
    },
  });
  cleanups.push(() => endpoint.close());
  const listeners = new Set<() => void>();
  const applied = vi.fn(async (request: BrowserControlRequest) => ({
    ...request,
    state: "applied" as const,
    generation: request.generation ?? randomUUID(),
  }));
  const source: DesktopBrowserHostPort = {
    instanceId: randomUUID(),
    bind: vi.fn(),
    revoke: vi.fn(() => {
      for (const fn of [...listeners]) fn();
    }),
    onDisconnected(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    grant: applied,
    fence: applied,
    finish: applied,
    inspect: applied,
    close: vi.fn(async () => {}),
  };
  const host = RuntimeHost.attach({
    origin,
    token: "local-test-token",
    localBrowserBinding: { descriptorPath: endpoint.descriptorPath, browserHost: source },
  });
  cleanups.push(async () => {
    await host.stop().catch(() => {});
    native?.dispose();
  });
  return {
    host,
    source,
    manual,
    detach,
    requests,
    streams,
    endpoint,
    releaseBinding,
    runtimeId,
    origin,
    get native() {
      return native!;
    },
    get channel() {
      return channel!;
    },
  };
}
it("awaits authenticated native binding, maps only fixed manual RPCs, and detaches without stopping independent HTTP", async () => {
  const f = await fixture();
  await f.host.start();
  expect(f.host.state()).toMatchObject({
    status: "ready",
    ownership: "attached",
    browserControl: "native",
    instanceId: f.runtimeId,
  });
  expect(f.source.bind).toHaveBeenCalledWith(f.runtimeId);
  const manual = { action: "open" as const, agentId: "a", sessionId: "manual", expectedRevision: 0 };
  await f.host.controlBrowserHumanSession(manual);
  expect(f.manual).toHaveBeenLastCalledWith("human", manual);
  const takeover = { agentId: "a", id: "intent", expectedRevision: 1, expectedLeaseId: "lease" };
  await f.host.takeOverBrowser(takeover);
  expect(f.manual).toHaveBeenLastCalledWith("takeover", takeover);
  const withdrawal = { ...takeover, id: "withdraw", cancelRequestId: "original-request" };
  await f.host.takeOverBrowser(withdrawal);
  expect(f.manual).toHaveBeenLastCalledWith("takeover", withdrawal);
  await f.host.reconcileBrowser({ agentId: "a", id: "original-op" });
  expect(f.manual).toHaveBeenLastCalledWith("reconcile", { agentId: "a", operationId: "original-op" });
  await f.host.finishBrowser({ agentId: "a", takeoverId: "take", requestId: "finish", expectedRevision: 2 });
  expect(f.manual).toHaveBeenLastCalledWith("finish", {
    agentId: "a",
    takeoverId: "take",
    requestId: "finish",
    expectedRevision: 2,
  });
  await f.host.confirmBrowserReview({ agentId: "a", requestId: "review", fingerprint: "a".repeat(64) });
  expect(f.manual).toHaveBeenLastCalledWith("review", {
    agentId: "a",
    requestId: "review",
    fingerprint: "a".repeat(64),
  });
  await f.host.stop();
  expect(f.source.close).toHaveBeenCalled();
  expect(f.requests.every((r) => r.startsWith("GET "))).toBe(true);
  expect((await fetch(f.origin + "/health")).ok).toBe(true);
  expect(f.host.state().browserControl).toBe("readonly");
  await expect(f.host.start()).rejects.toThrow();
});
it("keeps failed native close retryable through the original channel and never stops the Server", async () => {
  const f = await fixture();
  await f.host.start();
  vi.mocked(f.source.close).mockRejectedValueOnce(Error("unconfirmed"));
  await expect(f.host.stop()).rejects.toBeInstanceOf(LocalBrowserDetachError);
  expect(f.host.state()).toMatchObject({ status: "failed", browserControl: "readonly" });
  await f.host.stop();
  expect(f.requests.every((r) => r.startsWith("GET "))).toBe(true);
  expect((await fetch(f.origin + "/health")).ok).toBe(true);
});
it("fences lost transport, closes local resources and preserves the unconfirmed detach fact", async () => {
  const f = await fixture();
  await f.host.start();
  f.channel.frames.close();
  await vi.waitFor(() => expect(f.source.revoke).toHaveBeenCalled());
  await expect(
    f.host.takeOverBrowser({ agentId: "a", id: "x", expectedRevision: 1, expectedLeaseId: "lease" }),
  ).rejects.toMatchObject({ statusCode: 403 });
  await expect(f.host.stop()).rejects.toMatchObject({ localClosed: true });
  const previous = f.detach.mock.calls.length;
  await f.host.disconnectWithUnconfirmedBrowserDetach();
  await f.host.stop(); // Native window destruction repeats client cleanup, never the unknown Server detach.
  expect(f.detach).toHaveBeenCalledTimes(previous);
  expect(f.manual).not.toHaveBeenCalled();
  expect(f.host.state().message).toContain("待核对");
  await expect(f.host.start()).rejects.toThrow();
  expect((await fetch(f.origin + "/health")).ok).toBe(true);
  expect(f.host.state().browserControl).toBe("readonly");
  expect(f.requests.every((r) => r.startsWith("GET "))).toBe(true);
});

it("waits for an in-flight explicit binding before confirming disconnect and never publishes late ready", async () => {
  const f = await fixture(true);
  const states: string[] = [];
  f.host.on("state", (state) => states.push(state.status));
  const starting = f.host.start();
  const failedStart = expect(starting).rejects.toThrow();
  await vi.waitFor(() => expect(f.source.bind).toHaveBeenCalled());
  let stopped = false;
  const stopping = f.host.stop().then(() => {
    stopped = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(stopped).toBe(false);
  f.releaseBinding();
  await failedStart;
  await stopping;
  expect(states).not.toContain("ready");
  expect(f.source.close).toHaveBeenCalled();
  expect((await fetch(f.origin + "/health")).ok).toBe(true);
});

it("refuses the unknown-detach exit when local close is unconfirmed and preserves strict retry", async () => {
  const f = await fixture();
  await f.host.start();
  await expect(f.host.disconnectWithUnconfirmedBrowserDetach()).rejects.toThrow();
  vi.mocked(f.source.close).mockRejectedValue(Error("local page still open"));
  await expect(f.host.stop()).rejects.toMatchObject({ localClosed: false });
  await expect(f.host.disconnectWithUnconfirmedBrowserDetach()).rejects.toThrow();
  expect((await f.host.snapshot()).sequence).toBe(0);
  vi.mocked(f.source.close).mockResolvedValue();
  await f.host.stop();
  await expect(f.host.disconnectWithUnconfirmedBrowserDetach()).rejects.toThrow();
  expect(f.requests.every((request) => request.startsWith("GET "))).toBe(true);
});
