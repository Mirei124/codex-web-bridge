import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useRemoteWorkspaceModel } from "./workspace-model";
import { emptySnapshot, makeBridge, makeDevicesClient } from "../../test-bridge";
afterEach(cleanup);
function fixture(hostId = "worker-a") {
  const { bridge } = makeBridge();
  const snapshot = {
    ...emptySnapshot(),
    agents: [
      { id: "a", engine: "codex", name: "Alpha" },
      { id: "b", engine: "claude", name: "Beta" },
    ],
    conversations: [
      { id: "same", agentId: "a", cwd: "/a", title: `${hostId} Alpha` },
      { id: "beta", agentId: "b", cwd: "/b", title: "Beta conversation" },
      {
        id: "dedicated",
        agentId: "a",
        cwd: "/g",
        purpose: { kind: "group-member" as const, groupId: "g", memberId: "m" },
      },
    ],
  };
  return {
    bridge,
    props: {
      client: makeDevicesClient(bridge, { hostId, instanceId: `${hostId}-instance` }),
      workspace: { target: { hostId, instanceId: `${hostId}-instance` }, snapshot, profiles: [], bindings: {} },
      connected: true,
      connectionGeneration: 1,
      writable: true,
      busy: false,
      pollPaused: vi.fn(),
      onSelectConversation: vi.fn(),
    },
  };
}
it("keeps ordinary lists independent of navigation Agent and preserves drafts/unknowns when hidden or reconnected", () => {
  const f = fixture();
  const view = renderHook((props) => useRemoteWorkspaceModel(props), { initialProps: f.props });
  act(() => view.result.current.selectAgent("a"));
  expect(view.result.current.navigationLists.conversations.map((c) => c.id)).toEqual(["same", "beta"]);
  act(() => view.result.current.setConversationId("beta"));
  expect(view.result.current.agentId).toBe("b");
  expect(view.result.current.conversation?.agentId).toBe("b");
  act(() => {
    view.result.current.setMessages({ beta: "resident draft" });
    view.result.current.setUncertainSends({ beta: { id: "unknown-send", input: "original message" } });
    view.result.current.navigation.updateFilters({ agentId: "a", search: "Alpha" });
  });
  expect(view.result.current.navigationLists.conversations.map((c) => c.id)).toEqual(["same"]);
  expect(view.result.current.conversation?.id).toBe("beta");
  view.rerender({ ...f.props, connected: false, connectionGeneration: 2 });
  expect(view.result.current.navigation.filters.agentId).toBeNull();
  expect(view.result.current.navigationLists.availability).toBe("offline");
  expect(view.result.current.messages.beta).toBe("resident draft");
  expect(view.result.current.uncertainSends.beta.id).toBe("unknown-send");
  expect(view.result.current.conversation?.id).toBe("beta");
  expect(f.bridge.sendRemoteMessage).not.toHaveBeenCalled();
  expect(f.bridge.cancelRemoteExecution).not.toHaveBeenCalled();
});
it("isolates same conversation IDs on two resident devices and rejects dedicated conversation selection", () => {
  const a = fixture("worker-a"),
    b = fixture("worker-b");
  const left = renderHook(() => useRemoteWorkspaceModel(a.props));
  const right = renderHook(() => useRemoteWorkspaceModel(b.props));
  act(() => {
    left.result.current.setConversationId("same");
    right.result.current.setConversationId("same");
    left.result.current.setMessages({ same: "A draft" });
    left.result.current.navigation.updateFilters({ search: "missing" });
  });
  expect(left.result.current.conversation?.title).toBe("worker-a Alpha");
  expect(right.result.current.conversation?.title).toBe("worker-b Alpha");
  expect(right.result.current.messages.same).toBeUndefined();
  expect(right.result.current.navigationLists.conversations).toHaveLength(2);
  act(() => right.result.current.setConversationId("dedicated"));
  expect(right.result.current.conversation?.id).toBe("same");
});
it("uses the existing recovery management action path while ordinary remote messages cannot dispatch", async () => {
  const f = fixture(),
    target = f.props.workspace.target;
  f.props.client.connectPrimary({
    status: "failed",
    instanceId: "test-runtime",
    serviceOnline: true,
    remoteRecoveryOnly: true,
  });
  f.bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: f.props.workspace.snapshot });
  f.bridge.cancelRemoteExecution.mockImplementation(async (input) => ({
    state: {
      hostId: target.hostId,
      phase: "connected",
      runtime: { role: "worker", instanceId: target.instanceId, phase: "ready", healthy: true, cron: "suspended" },
    },
    operation: {
      ...target,
      requestId: input.requestId,
      action: "cancelExecution",
      target: input.executionId,
      requestHash: "hash",
      state: "accepted",
      createdAt: "now",
      updatedAt: "now",
    },
    result: {
      id: input.executionId,
      conversationId: "same",
      agentId: "a",
      input: "original",
      status: "cancelled",
      attempts: 1,
    },
  }));
  const model = renderHook(() => useRemoteWorkspaceModel({ ...f.props, writable: false }));
  let result: Awaited<ReturnType<typeof model.result.current.activityBridge.cancelExecution>>;
  await act(async () => {
    result = await model.result.current.activityBridge.cancelExecution("original");
  });
  expect(result!.status).toBe("cancelled");
  expect(f.bridge.cancelRemoteExecution).toHaveBeenCalledOnce();
  await expect(
    model.result.current.conversationBridge.sendMessage({ id: "new", conversationId: "same", input: "must not send" }),
  ).rejects.toMatchObject({ beforeDispatch: true });
  expect(f.bridge.sendRemoteMessage).not.toHaveBeenCalled();
});
