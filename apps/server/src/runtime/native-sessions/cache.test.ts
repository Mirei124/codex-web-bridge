import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";
import { RuntimeServiceError } from "../service-errors.js";
import type { NativeHistoryRecords } from "@cwb/runtime-core";

it("replaces a verified display projection, preserves unavailable history, and cascades removal", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cwb-ns05-")));
  const path = join(root, "runtime.sqlite");
  const start = (instanceId: string) => {
    const store = new RuntimeStorage(path);
    const runtime = new RuntimeService({ store, instanceId, agentDataDirectory: join(root, "owned", "agents") });
    return { runtime, store, cache: runtime.nativeSessionCache };
  };
  let service = start("before");
  try {
    const source = {
      deviceId: service.runtime.nativeSessions.deviceId,
      engine: "codex" as const,
      environmentId: "fixture",
    };
    const nativeId = "00000000-0000-4000-8000-000000000001";
    const proof = await service.runtime.nativeSessions.confirmDiscovered({
      ...source,
      nativeId,
      instanceId: "before",
      cwd: root,
      kind: "top-level",
    });
    const original = service.runtime.nativeSessions.associate({
      source,
      requestId: "associate",
      projectId: null,
      proof,
    });
    const target = { source, associationId: original.associationId };
    const records = (title: string, messages: string[]): NativeHistoryRecords => ({
      session: { nativeId, cwd: root, archived: false, title, firstPrompt: messages[0] ?? "" },
      turns: messages.map((text) => ({ items: [{ kind: "user", text }] })),
    });
    const read = vi.spyOn(service.runtime.nativeHistory, "readAssociated");
    expect(service.cache.read(target)).toEqual({ associationId: target.associationId, state: "unverified" });
    read.mockResolvedValue(records("first", ["one", "two"]));
    const first = await service.cache.refresh(target);
    expect(first).toMatchObject({
      state: "ready",
      cache: { turns: [{ items: [{ text: "one" }] }, { items: [{ text: "two" }] }] },
    });
    read.mockResolvedValue(records("renamed", ["rewritten", "two"]));
    const edited = await service.cache.refresh(target);
    expect(edited.cache?.version).not.toBe(first.cache?.version);
    read.mockRejectedValue(new RuntimeServiceError("no access", 403));
    expect(await service.cache.refresh(target)).toMatchObject({ state: "unavailable", cache: edited.cache });
    read.mockRejectedValue(new RuntimeServiceError("missing", 404));
    expect(await service.cache.refresh(target)).toMatchObject({ state: "missing", cache: edited.cache });
    await service.runtime.stopOwnedExecutions();
    service.store.close();
    service = start("after");
    expect(service.cache.read(target)).toMatchObject({ state: "unverified", cache: edited.cache });
    vi.spyOn(service.runtime.nativeHistory, "readAssociated").mockResolvedValue(records("truncated", []));
    expect(await service.cache.refresh(target)).toMatchObject({
      state: "ready",
      cache: { turns: [], session: { title: "truncated" } },
    });
    service.runtime.nativeSessions.remove({ ...target, requestId: "remove", expectedRevision: 0 });
    expect(service.store.nativeSessions.cache(target.associationId)).toBeUndefined();
    expect(() => service.cache.read(target)).toThrow();
  } finally {
    await service.runtime.stopOwnedExecutions();
    service.store.close();
    await rm(root, { recursive: true, force: true });
  }
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((ok) => (resolve = ok));
  return { promise, resolve };
}

it("shares one watcher, ignores its own index writes, and fences old reads and closed viewers", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cwb-ns05-watch-")));
  const store = new RuntimeStorage(join(root, "runtime.sqlite"));
  const runtime = new RuntimeService({
    store,
    instanceId: "runtime",
    agentDataDirectory: join(root, "owned", "agents"),
  });
  try {
    const source = { deviceId: runtime.nativeSessions.deviceId, engine: "codex" as const, environmentId: "fixture" };
    const nativeId = "00000000-0000-4000-8000-000000000002";
    const proof = await runtime.nativeSessions.confirmDiscovered({
      ...source,
      nativeId,
      instanceId: "runtime",
      cwd: root,
      kind: "top-level",
    });
    const associated = runtime.nativeSessions.associate({ source, requestId: "associate", projectId: null, proof });
    const target = { source, associationId: associated.associationId };
    const cache = runtime.nativeSessionCache;
    const records = (title: string): NativeHistoryRecords => ({
      session: { nativeId, cwd: root, archived: false, title, firstPrompt: "" },
      turns: [],
    });
    const stopWatching = vi.fn();
    let change!: Parameters<typeof runtime.nativeHistory.watchAssociated>[1];
    const watch = vi.spyOn(runtime.nativeHistory, "watchAssociated").mockImplementation(async (_target, handle) => {
      change = handle;
      return stopWatching;
    });
    const baseline = deferred<NativeHistoryRecords>();
    const read = vi
      .spyOn(runtime.nativeHistory, "readAssociated")
      .mockReturnValueOnce(baseline.promise)
      .mockImplementationOnce(async () => {
        change("index");
        return records("external index rename");
      })
      .mockResolvedValue(records("verified"));
    const first = vi.fn(),
      second = vi.fn();
    const one = cache.open(target, first),
      two = cache.open(target, second);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    change("index");
    baseline.resolve(records("initial"));
    expect(await one.ready).toEqual(await two.ready);
    expect(watch).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(cache.read(target).cache?.session.title).toBe("external index rename"));
    await new Promise((resolve) => setTimeout(resolve, 220));
    expect(read).toHaveBeenCalledTimes(2);
    const firstCount = first.mock.calls.length;
    const secondCount = second.mock.calls.length;

    one.close();
    expect(stopWatching).not.toHaveBeenCalled();
    change("history");
    change("history");
    await vi.waitFor(() => expect(second).toHaveBeenCalledTimes(secondCount + 1));
    expect(read).toHaveBeenCalledTimes(3);
    expect(first).toHaveBeenCalledTimes(firstCount);

    const late = deferred<NativeHistoryRecords>();
    read.mockReturnValueOnce(late.promise).mockResolvedValueOnce(records("newer"));
    const older = cache.refresh(target);
    expect(await cache.refresh(target)).toMatchObject({ state: "ready", cache: { session: { title: "newer" } } });
    late.resolve(records("older"));
    expect(await older).toMatchObject({ state: "unverified" });
    expect(cache.read(target).cache?.session.title).toBe("newer");

    const onClose = deferred<NativeHistoryRecords>();
    read.mockReturnValueOnce(onClose.promise);
    change("history");
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(6));
    two.close();
    expect(stopWatching).toHaveBeenCalledOnce();
    onClose.resolve(records("discard closing result"));
    await Promise.resolve();
    expect(cache.read(target).cache?.session.title).toBe("newer");

    const pending = deferred<NativeHistoryRecords>();
    read.mockReturnValueOnce(pending.promise);
    const oldRead = cache.refresh(target);
    runtime.nativeSessions.remove({ ...target, requestId: "unlink", expectedRevision: 0 });
    const successor = runtime.nativeSessions.associate({ source, requestId: "relink", projectId: null, proof });
    pending.resolve(records("cannot resurrect old link"));
    expect(await oldRead).toEqual({ associationId: target.associationId, state: "unverified" });
    expect(store.nativeSessions.cache(target.associationId)).toBeUndefined();
    expect(cache.read({ source, associationId: successor.associationId }).cache).toBeUndefined();

    const remaining = cache.open({ source, associationId: successor.associationId }, vi.fn());
    await remaining.ready;
    await runtime.stopOwnedExecutions();
    expect(stopWatching).toHaveBeenCalledTimes(2);
  } finally {
    await runtime.stopOwnedExecutions();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});
