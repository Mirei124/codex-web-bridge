import { expect, it, vi } from "vitest";
import type { NativeResponse } from "@cwb/desktop-contracts";
import type { StoredExecution } from "@cwb/runtime-core";
import { RemoteConversationPanes } from "./remote-panes";
import { deferred, flush, makeBridge, makeDevicesClient } from "../../test-bridge";
const target = { hostId: "h", instanceId: "worker" };
const origin = { ...target, primaryInstanceId: "test-runtime" };
const execution: StoredExecution = {
  id: "execution",
  conversationId: "conversation",
  agentId: "agent",
  input: "original",
  status: "unknown",
  attempts: 1,
};
function setup() {
  const f = makeBridge();
  const devices = makeDevicesClient(f.bridge, target);
  const registry = new RemoteConversationPanes(devices);
  const reconnect = () => {
    devices.setState({ hostId: "h", phase: "disconnected" });
    devices.setState({
      hostId: "h",
      phase: "connected",
      runtime: { role: "worker", instanceId: "worker", phase: "ready", healthy: true, cron: "suspended" },
    });
  };
  return { ...f, devices, actions: registry.actions, reconnect };
}
for (const late of ["success", "beforeDispatch"] as const) {
  it(`keeps a newer original-request check when the old ${late} arrives after a source change`, async () => {
    const f = setup();
    let reject!: (error: unknown) => void;
    let resolve!: (value: StoredExecution) => void;
    const ack = {
      promise: new Promise<StoredExecution>((ok, fail) => {
        resolve = ok;
        reject = fail;
      }),
      resolve: (value: StoredExecution) => resolve(value),
      reject: (error: unknown) => reject(error),
    };
    vi.spyOn(f.devices, "mutation").mockImplementation(() => ack.promise as never);
    const writing = f.actions.run(origin, "Device A", execution, "cancelExecution");
    const outcome = writing.catch((error) => error);
    await flush();
    const proof = f.actions.getSnapshot().records[0]!;
    f.reconnect();
    const receipt = deferred<Awaited<ReturnType<typeof f.bridge.remoteRuntimeOperations>>>();
    f.bridge.remoteRuntimeOperations.mockReturnValue(receipt.promise);
    const checking = f.actions.check(proof.id);
    await flush();
    expect(f.actions.getSnapshot().records[0]).toMatchObject({ id: proof.id, busy: true });
    if (late === "success") ack.resolve({ ...execution, status: "cancelled" });
    else ack.reject(Object.assign(Error("old fence"), { beforeDispatch: true }));
    await outcome;
    expect(f.actions.getSnapshot().records[0]).toMatchObject({ id: proof.id, busy: true });
    receipt.resolve([
      {
        ...target,
        requestId: proof.id,
        action: "cancelExecution",
        target: execution.id,
        requestHash: "hash",
        state: "accepted",
        createdAt: "now",
        updatedAt: "now",
      },
    ]);
    await checking;
    expect(f.actions.getSnapshot().records).toEqual([]);
    expect(f.devices.mutation).toHaveBeenCalledOnce();
    expect(f.bridge.remoteRuntimeOperations).toHaveBeenCalledOnce();
  });
}
it("retains an approval's original execution target across closed presentations and checks without replay", async () => {
  const f = setup();
  f.bridge.respondRemote.mockRejectedValue(Error("ACK lost"));
  await expect(
    f.actions.respond(origin, "Device A", execution, {
      requestId: "approval",
      nativeTurnId: "turn",
      executionId: execution.id,
      attempt: 1,
      decision: "accept",
    } as NativeResponse),
  ).rejects.toThrow("ACK lost");
  const proof = f.actions.getSnapshot().records[0]!;
  expect(proof).toMatchObject({ action: "respond", executionId: execution.id, busy: false });
  // There is no mounted pane: the source registry owns this proof.
  f.bridge.remoteRuntimeOperations.mockResolvedValue([
    {
      ...target,
      requestId: proof.id,
      action: "respond",
      target: "approval",
      requestHash: "hash",
      state: "accepted",
      createdAt: "now",
      updatedAt: "now",
    },
  ]);
  await f.actions.check(proof.id);
  expect(f.actions.getSnapshot().records[0]?.id).toBe(proof.id);
  f.bridge.remoteRuntimeOperations.mockResolvedValue([
    {
      ...target,
      requestId: proof.id,
      action: "respond",
      target: execution.id,
      requestHash: "hash",
      state: "accepted",
      createdAt: "now",
      updatedAt: "now",
    },
  ]);
  await f.actions.check(proof.id);
  expect(f.actions.getSnapshot().records).toEqual([]);
  expect(f.bridge.respondRemote).toHaveBeenCalledOnce();
  expect(execution.status).toBe("unknown");
});
