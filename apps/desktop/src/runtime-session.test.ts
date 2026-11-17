import { expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { RuntimeSession, type RuntimeGeneration } from "./runtime-session.js";
import { RuntimeStopError, type RuntimeHost } from "./runtime-host.js";
import type { DesktopState } from "@cwb/desktop-contracts";
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}
function generation(id: string) {
  let state: DesktopState = { status: "starting", ownership: "owned", instanceId: id };
  const host = Object.assign(new EventEmitter(), {
    state: () => state,
    start: vi.fn(async () => {
      state = { ...state, status: "ready" };
      host.emit("state", state);
    }),
    stop: vi.fn(async () => {}),
    detachRemotesAndStop: vi.fn(async () => {}),
    snapshot: vi.fn(async () => ({ id })),
  });
  const closePresentation = vi.fn(async () => {}),
    invalidatePresentation = vi.fn();
  return {
    host,
    closePresentation,
    invalidatePresentation,
    entry: {
      host: host as unknown as RuntimeHost,
      closePresentation,
      invalidatePresentation,
    } satisfies RuntimeGeneration,
  };
}
it("keeps one facade while strictly stopping the old generation and rejecting late events/IO", async () => {
  const a = generation("a"),
    b = generation("b"),
    factory = vi.fn().mockResolvedValueOnce(a.entry).mockResolvedValueOnce(b.entry),
    session = new RuntimeSession("owned", factory),
    facade = session.facade;
  const events: unknown[] = [];
  facade.on("runtime-event", (event) => events.push(event));
  await Promise.all([facade.start(), facade.start()]);
  expect(factory).toHaveBeenCalledTimes(1);
  const response = deferred<{ id: string }>();
  a.host.snapshot.mockReturnValue(response.promise);
  const old = facade.snapshot().catch((error) => error);
  const stopping = deferred<void>();
  a.host.stop.mockReturnValue(stopping.promise);
  const stop = facade.stop();
  expect(facade.state().status).toBe("stopping");
  expect(a.invalidatePresentation).toHaveBeenCalledTimes(1);
  await expect(facade.snapshot()).rejects.toMatchObject({ statusCode: 409 });
  a.host.emit("runtime-event", { old: true });
  expect(events).toEqual([]);
  stopping.resolve();
  await stop;
  expect(a.closePresentation).toHaveBeenCalledTimes(1);
  expect(facade.state().status).toBe("stopped");
  await facade.start();
  expect(facade.state()).toMatchObject({ status: "ready", instanceId: "b" });
  expect(factory).toHaveBeenCalledTimes(2);
  response.resolve({ id: "a" });
  const failure = await old;
  expect(failure).toBeInstanceOf(Error);
  expect(failure.statusCode).toBeUndefined();
  a.host.emit("runtime-event", { retired: true });
  b.host.emit("runtime-event", { new: true });
  expect(events).toEqual([{ new: true }]);
  expect(facade).toBe(session.facade);
  await facade.stop();
});
it("does not reinterpret remote-only stop failure as permission to replace owned host", async () => {
  const a = generation("a"),
    factory = vi.fn(async () => a.entry),
    session = new RuntimeSession("owned", factory);
  await session.facade.start();
  const failure = new RuntimeStopError("remote remains", true);
  a.host.stop.mockRejectedValueOnce(failure);
  await expect(session.facade.stop()).rejects.toBe(failure);
  expect(session.facade.state().status).toBe("failed");
  expect(a.host.detachRemotesAndStop).not.toHaveBeenCalled();
  await expect(session.facade.start()).rejects.toMatchObject({ statusCode: 409 });
  expect(factory).toHaveBeenCalledTimes(1);
  await session.facade.stop();
  expect(session.facade.state().status).toBe("stopped");
});
it("retains the original presenter for retry when its cleanup fails", async () => {
  const a = generation("a"),
    factory = vi.fn(async () => a.entry),
    session = new RuntimeSession("owned", factory);
  await session.facade.start();
  a.closePresentation.mockRejectedValueOnce(Error("shield remains"));
  await expect(session.facade.stop()).rejects.toThrow("shield remains");
  await expect(session.facade.start()).rejects.toMatchObject({ statusCode: 409 });
  await session.facade.stop();
  expect(a.closePresentation).toHaveBeenCalledTimes(2);
  expect(factory).toHaveBeenCalledTimes(1);
  expect(session.facade.state().status).toBe("stopped");
});
it("does not swallow cleanup failure when stop arrives during factory preparation", async () => {
  const a = generation("a"),
    preparing = deferred<RuntimeGeneration>(),
    factory = vi.fn(() => preparing.promise),
    session = new RuntimeSession("owned", factory);
  const start = session.facade.start(),
    stop = session.facade.stop();
  a.host.stop.mockRejectedValueOnce(Error("not closed"));
  preparing.resolve(a.entry);
  await start;
  await expect(stop).rejects.toThrow("not closed");
  expect(a.host.start).not.toHaveBeenCalled();
  expect(session.facade.state().status).toBe("failed");
  await expect(session.facade.start()).rejects.toMatchObject({ statusCode: 409 });
  await session.facade.stop();
  expect(session.facade.state().status).toBe("stopped");
});
it("does not restart or turn an attached connection into owned", async () => {
  const a = generation("attached"),
    factory = vi.fn(async () => a.entry),
    session = new RuntimeSession("attached", factory);
  await session.facade.start();
  await session.facade.stop();
  await expect(session.facade.start()).rejects.toMatchObject({ statusCode: 409 });
  expect(factory).toHaveBeenCalledTimes(1);
  expect(session.facade.state().ownership).toBe("attached");
});
it("broadcasts and preserves retry after a synchronous native invalidation failure", async () => {
  const a = generation("a"),
    factory = vi.fn(async () => a.entry),
    session = new RuntimeSession("owned", factory);
  await session.facade.start();
  const states: string[] = [];
  session.facade.on("state", (state) => states.push(state.status));
  a.invalidatePresentation.mockImplementationOnce(() => {
    throw Error("native fence failed");
  });
  await expect(session.facade.stop()).rejects.toThrow("native fence failed");
  expect(states).toEqual(["stopping", "failed"]);
  await expect(session.facade.start()).rejects.toMatchObject({ statusCode: 409 });
  expect(factory).toHaveBeenCalledTimes(1);
  await session.facade.stop();
  expect(session.facade.state().status).toBe("stopped");
});
it("installs single-flight before a synchronous state listener reenters start and stop", async () => {
  const a = generation("a"),
    factory = vi.fn(async () => a.entry),
    session = new RuntimeSession("owned", factory);
  let start: Promise<void> | undefined, stop: Promise<void> | undefined;
  session.facade.on("state", (state) => {
    if (state.status === "starting") start = session.facade.start();
    if (state.status === "stopping") stop = session.facade.stop();
  });
  const initial = session.facade.start();
  expect(start).toBe(initial);
  await initial;
  expect(factory).toHaveBeenCalledTimes(1);
  const ending = session.facade.stop();
  expect(stop).toBe(ending);
  await ending;
  expect(a.host.stop).toHaveBeenCalledTimes(1);
});
it("keeps original command IDs readable and rejects duplicate/CAS/malformed lifecycle intents", async () => {
  const a = generation("a"),
    b = generation("b"),
    factory = vi.fn().mockResolvedValueOnce(a.entry).mockResolvedValueOnce(b.entry),
    session = new RuntimeSession("owned", factory);
  await session.facade.start();
  const command = {
    requestId: "00000000-0000-4000-8000-000000000001",
    expectedRevision: session.ownedState().revision,
    action: "stop" as const,
  };
  expect(session.ownedCommand(command).state).toBe("sending");
  expect(() => session.ownedCommand(command)).toThrow(expect.objectContaining({ statusCode: 409 }));
  await session.facade.stop();
  await Promise.resolve();
  expect(session.ownedReceipt(command.requestId)).toMatchObject({
    state: "confirmed",
    result: { desktop: { status: "stopped" } },
  });
  expect(() =>
    session.ownedCommand({ ...command, requestId: "00000000-0000-4000-8000-000000000002", action: "start" }),
  ).toThrow(expect.objectContaining({ statusCode: 409 }));
  expect(() => session.ownedCommand({ ...command, extra: true })).toThrow(expect.objectContaining({ statusCode: 400 }));
  session.ownedCommand({
    ...command,
    requestId: "00000000-0000-4000-8000-000000000003",
    expectedRevision: session.ownedState().revision,
    action: "start",
  });
  await session.facade.start();
  await Promise.resolve();
  expect(session.ownedState().desktop.instanceId).toBe("b");
  expect(factory).toHaveBeenCalledTimes(2);
  await session.facade.stop();
});
it("retains only the existing remote recovery routes after a remote-only stop failure", async () => {
  const a = generation("a"),
    session = new RuntimeSession("owned", async () => a.entry);
  await session.facade.start();
  a.host.state = () => ({ status: "failed", ownership: "owned", serviceOnline: true, remoteRecoveryOnly: true });
  a.host.stop.mockRejectedValueOnce(new RuntimeStopError("remote only", true));
  (a.host as unknown as Record<string, unknown>).remoteHostState = vi.fn(async () => ({ phase: "unknown" }));
  await expect(session.facade.stop()).rejects.toThrow("remote only");
  expect(await session.facade.remoteHostState("host")).toEqual({ phase: "unknown" });
  await expect(session.facade.createAgent({ id: "a", engine: "codex" })).rejects.toMatchObject({ statusCode: 409 });
  await session.facade.stop();
});
