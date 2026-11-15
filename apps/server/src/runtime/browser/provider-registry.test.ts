import { expect, it, vi } from "vitest";
import type { BrowserHostPort, BrowserControlRequest, BrowserControlReceipt } from "@cwb/runtime-core";
import { BrowserProviderRegistry } from "./provider-registry.js";
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function provider(instanceId: string) {
  let connected = true;
  const callbacks: Array<() => void> = [];
  const applied = async (request: BrowserControlRequest): Promise<BrowserControlReceipt> => ({
    ...request,
    state: "applied",
    generation: request.generation ?? "page-generation",
  });
  const host = {
    instanceId,
    get canCloseDisconnected() {
      return connected;
    },
    grant: vi.fn(applied),
    fence: vi.fn(applied),
    finish: vi.fn(applied),
    inspect: vi.fn(applied),
    close: vi.fn(async () => {}),
    onDisconnected(callback: () => void) {
      callbacks.push(callback);
      return () => {};
    },
  } satisfies BrowserHostPort;
  return {
    host,
    lost(physical: boolean) {
      connected = !physical;
      callbacks.forEach((callback) => callback());
    },
    physicalOnly() {
      connected = false;
    },
  };
}
const request = (hostInstanceId = "first"): BrowserControlRequest => ({
  id: "request",
  kind: "grant",
  agentId: "a",
  runtimeInstanceId: "runtime",
  hostInstanceId,
  owner: { leaseId: "lease", executionId: "execution", conversationId: "conversation", attempt: 1 },
});
it("blocks new IO immediately and drains original work before close/proof, then permits a fresh provider", async () => {
  const first = provider("first"),
    registry = new BrowserProviderRegistry(first.host),
    old = registry.host!;
  const grant = deferred<BrowserControlReceipt>(),
    closing = deferred<void>();
  first.host.grant.mockReturnValueOnce(grant.promise);
  first.host.close.mockReturnValueOnce(closing.promise);
  const pending = old.grant(request());
  await vi.waitFor(() => expect(first.host.grant).toHaveBeenCalledOnce());
  const proof = vi.fn(),
    detach = registry.detach("first", async () => {}, proof);
  expect(registry.available).toBe(false);
  await expect(old.fence(request())).rejects.toHaveProperty("statusCode", 503);
  expect(() => registry.attach(provider("second").host)).toThrow();
  expect(first.host.close).not.toHaveBeenCalled();
  grant.resolve({ ...request(), state: "applied", generation: "page" });
  await pending;
  await vi.waitFor(() => expect(first.host.close).toHaveBeenCalledOnce());
  expect(proof).not.toHaveBeenCalled();
  closing.resolve();
  await detach;
  expect(proof).toHaveBeenCalledOnce();
  registry.attach(provider("second").host);
  expect(registry.available).toBe(true);
  await expect(old.inspect(request())).rejects.toHaveProperty("statusCode", 503);
});
it("retains failed detach for explicit retry and never writes a proof before acknowledged close", async () => {
  const first = provider("first"),
    registry = new BrowserProviderRegistry(first.host),
    proof = vi.fn();
  first.host.close.mockRejectedValueOnce(Error("lost ACK"));
  await expect(registry.detach("first", async () => {}, proof)).rejects.toThrow("lost ACK");
  expect(proof).not.toHaveBeenCalled();
  expect(() => registry.attach(provider("second").host)).toThrow();
  await registry.detach("first", async () => {}, proof);
  expect(proof).toHaveBeenCalledOnce();
  registry.attach(provider("second").host);
  expect(registry.available).toBe(true);
});
it("distinguishes logical revocation from later physical loss without a second callback", async () => {
  const first = provider("first"),
    registry = new BrowserProviderRegistry(first.host);
  first.lost(false);
  expect(registry.available).toBe(false);
  expect(() => registry.attach(provider("second").host)).toThrow();
  first.physicalOnly();
  registry.attach(provider("second").host);
  first.lost(true);
  expect(registry.available).toBe(true);
  expect(first.host.close).not.toHaveBeenCalled();
});
it("rejects late old-host results and callbacks after physical loss and explicit new binding", async () => {
  const first = provider("first"),
    registry = new BrowserProviderRegistry(first.host),
    grant = deferred<BrowserControlReceipt>();
  first.host.grant.mockReturnValueOnce(grant.promise);
  const pending = registry.host!.grant(request());
  await vi.waitFor(() => expect(first.host.grant).toHaveBeenCalledOnce());
  first.lost(true);
  const generation = registry.attach(provider("second").host);
  grant.resolve({ ...request(), state: "applied", generation: "old-page" });
  await expect(pending).rejects.toThrow("changed");
  first.lost(true);
  expect(registry.matches(generation)).toBe(true);
});

it("rejects a synchronously offline source and releases its returned subscription before allowing another provider", () => {
  const registry = new BrowserProviderRegistry(),
    first = provider("first"),
    unsubscribe = vi.fn();
  first.host.onDisconnected = (callback) => {
    callback();
    return unsubscribe;
  };
  expect(() => registry.attach(first.host)).toThrow("注册完成前");
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(registry.available).toBe(false);
  registry.attach(provider("second").host);
  expect(registry.available).toBe(true);
});
