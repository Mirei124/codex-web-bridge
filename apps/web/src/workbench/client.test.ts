import { describe, expect, it } from "vitest";
import type { DesktopState, RuntimeSnapshot } from "@cwb/desktop-contracts";
import { WorkbenchClient, applyRuntimeEvent } from "./client";
import { deferred, emptySnapshot, flush, makeBridge } from "./test-bridge";
describe("workbench snapshot and lifecycle", () => {
  it("ignores replay at or before the snapshot cursor", () => {
    const snapshot = {
      ...emptySnapshot(),
      sequence: 9,
      executions: [
        {
          id: "e",
          conversationId: "c",
          agentId: "a",
          input: "x",
          status: "running" as const,
          attempts: 1,
          output: "hello",
        },
      ],
    };
    const result = applyRuntimeEvent(snapshot, {
      sequence: 9,
      event: { type: "execution.output", conversationId: "c", executionId: "e", text: "hello" },
    });
    expect(result).toBe(snapshot);
    expect(result.executions[0].output).toBe("hello");
  });
  it("replaces a conversation cwd from a durable update without changing its identity", () => {
    const snapshot = { ...emptySnapshot(), conversations: [{ id: "c", agentId: "a", cwd: "/old" }] };
    const next = applyRuntimeEvent(snapshot, {
      sequence: 1,
      event: { type: "conversation.updated", conversation: { id: "c", agentId: "a", cwd: "/new" } },
    });
    expect(next.conversations).toEqual([{ id: "c", agentId: "a", cwd: "/new" }]);
    expect(snapshot.conversations[0].cwd).toBe("/old");
  });
  it("folds events which arrive during snapshot loading exactly once", async () => {
    const { bridge, emit } = makeBridge();
    const loading = deferred<RuntimeSnapshot>();
    bridge.snapshot.mockReturnValue(loading.promise);
    const client = new WorkbenchClient(bridge);
    const dispose = client.start();
    await flush();
    emit({ sequence: 2, event: { type: "execution.output", conversationId: "c", executionId: "e", text: " world" } });
    loading.resolve({
      ...emptySnapshot(),
      sequence: 1,
      executions: [
        { id: "e", conversationId: "c", agentId: "a", input: "x", status: "running", attempts: 1, output: "hello" },
      ],
    });
    await flush();
    expect(client.getState().snapshot?.executions[0].output).toBe("hello world");
    emit({ sequence: 2, event: { type: "execution.output", conversationId: "c", executionId: "e", text: " world" } });
    expect(client.getState().snapshot?.executions[0].output).toBe("hello world");
    dispose();
  });
  it("fences stale state responses across stop/start", async () => {
    const { bridge } = makeBridge();
    const old = deferred<DesktopState>();
    bridge.state.mockReturnValueOnce(old.promise);
    const client = new WorkbenchClient(bridge);
    client.start()();
    const dispose = client.start();
    await flush();
    old.resolve({ status: "failed", message: "old" });
    await flush();
    expect(client.getState().desktop.status).toBe("ready");
    dispose();
  });
  it("does not let an old snapshot or its finally clear a new loading generation", async () => {
    const { bridge } = makeBridge();
    const old = deferred<RuntimeSnapshot>(),
      current = deferred<RuntimeSnapshot>();
    bridge.snapshot.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
    const client = new WorkbenchClient(bridge);
    const firstStop = client.start();
    await flush();
    firstStop();
    const stop = client.start();
    await flush();
    old.resolve({ ...emptySnapshot(), sequence: 999 });
    await flush();
    void client.refresh();
    expect(bridge.snapshot).toHaveBeenCalledTimes(2);
    current.resolve({ ...emptySnapshot(), sequence: 4 });
    await flush();
    expect(client.getState().snapshot?.sequence).toBe(4);
    stop();
  });
});

it("projects a device project event without changing conversations or accepting an older replay", () => {
  const before = { ...emptySnapshot(), conversations: [{ id: "c", agentId: "a", projectId: "p", cwd: "/old" }] };
  const project = { id: "p", name: "Renamed", cwd: "/new-default", archived: true, revision: 2 };
  const after = applyRuntimeEvent(before, { sequence: 3, event: { type: "project.updated", project } });
  expect(after.projects).toEqual([project]);
  expect(after.conversations).toEqual(before.conversations);
  expect(
    applyRuntimeEvent(after, { sequence: 2, event: { type: "project.updated", project: { ...project, revision: 1 } } }),
  ).toBe(after);
});
it("fences an old snapshot while an owned restart loads a new instance", async () => {
  const { bridge, states, emit } = makeBridge();
  bridge.state.mockResolvedValue({ status: "ready", ownership: "owned", instanceId: "a" });
  const old = deferred<RuntimeSnapshot>();
  bridge.snapshot.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ ...emptySnapshot(), sequence: 3 });
  const client = new WorkbenchClient(bridge),
    close = client.start();
  await flush();
  for (const listener of states) listener({ status: "stopping", ownership: "owned", instanceId: "a" });
  expect(client.getState().snapshot).toBeUndefined();
  emit({
    sequence: 999,
    event: { type: "conversation.updated", conversation: { id: "retired", agentId: "a", cwd: "/old" } },
  });
  for (const listener of states) listener({ status: "stopped", ownership: "owned" });
  for (const listener of states) listener({ status: "ready", ownership: "owned", instanceId: "b" });
  await flush();
  expect(bridge.snapshot).toHaveBeenCalledTimes(2);
  old.resolve({ ...emptySnapshot(), sequence: 888 });
  await flush();
  expect(client.getState().snapshot?.sequence).toBe(3);
  expect(client.getState().snapshot?.conversations).toEqual([]);
  close();
});
