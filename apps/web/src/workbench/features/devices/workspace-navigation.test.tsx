import { useState } from "react";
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
it("keeps ordinary lists independent of navigation Agent and preserves drafts/unknowns when hidden or reconnected", async () => {
  const f = fixture();
  const view = renderHook((props) => useRemoteWorkspaceModel(props), { initialProps: f.props });
  act(() => view.result.current.selectAgent("a"));
  expect(view.result.current.navigationLists.conversations.map((c) => c.id)).toEqual(["same", "beta"]);
  act(() => view.result.current.setConversationId("beta"));
  expect(view.result.current.agentId).toBe("b");
  expect(view.result.current.conversation?.agentId).toBe("b");
  const model = view.result.current;
  const quick = model.quickAdapter;
  const pane = model.registry.get(model.origin, "beta", "b", "Worker A");
  f.bridge.sendRemoteMessage.mockRejectedValue(new Error("ACK lost"));
  quick.quick.setSourceMessage(quick.draftInstanceId, "beta", "original message");
  await act(async () => {
    await pane.submit("send");
  });
  const proof = pane.getSnapshot().pending;
  expect(proof).toBeDefined();
  act(() => {
    quick.quick.setSourceMessage(quick.draftInstanceId, "beta", "resident draft");
    view.result.current.navigation.updateFilters({ agentIds: ["a"], search: "Alpha" });
  });
  expect(view.result.current.navigationLists.conversations.map((c) => c.id)).toEqual(["same"]);
  expect(view.result.current.conversation?.id).toBe("beta");
  act(() => f.props.client.setState({ hostId: f.props.workspace.target.hostId, phase: "disconnected" }));
  view.rerender({ ...f.props, connected: false, connectionGeneration: 2 });
  expect(view.result.current.navigation.filters.agentIds).toEqual([]);
  expect(view.result.current.navigationLists.availability).toBe("offline");
  expect(quick.quick.messageDraft(quick.draftInstanceId, "beta").text).toBe("resident draft");
  expect(pane.getSnapshot().pending).toBe(proof);
  expect(view.result.current.conversation?.id).toBe("beta");
  expect(f.bridge.sendRemoteMessage).toHaveBeenCalledOnce();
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
    left.result.current.quickAdapter.quick.setSourceMessage(
      left.result.current.quickAdapter.draftInstanceId,
      "same",
      "A draft",
    );
    left.result.current.navigation.updateFilters({ search: "missing" });
  });
  expect(left.result.current.conversation?.title).toBe("worker-a Alpha");
  expect(right.result.current.conversation?.title).toBe("worker-b Alpha");
  expect(
    right.result.current.quickAdapter.quick.messageDraft(right.result.current.quickAdapter.draftInstanceId, "same")
      .text,
  ).toBe("");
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
  const current = model.result.current;
  current.quickAdapter.quick.setSourceMessage(current.quickAdapter.draftInstanceId, "same", "must not send");
  const pane = current.registry.get(current.origin, "same", "a", "Worker A");
  await act(async () => {
    await pane.submit("send");
  });
  expect(pane.getSnapshot().pending).toBeUndefined();
  expect(f.bridge.sendRemoteMessage).not.toHaveBeenCalled();
});
it("never applies a cancelled picker callback to a newer same-source conversation intent", async () => {
  const f = fixture();
  const model = renderHook(() => useRemoteWorkspaceModel(f.props));
  let first!: Promise<void>;
  act(() => {
    first = model.result.current.chooseDirectory("same");
  });
  const old = model.result.current.directoryFor!;
  act(() => model.result.current.cancelDirectory("same"));
  await first;
  let second!: Promise<void>;
  act(() => {
    second = model.result.current.chooseDirectory("beta");
  });
  const latest = model.result.current.directoryFor!;
  const selection = {
    ...f.props.workspace.target,
    path: "/selected",
    selectionId: "grant",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  act(() => model.result.current.selectDirectory(old, selection));
  expect(model.result.current.directoryFor).toBe(latest);
  expect(f.bridge.changeRemoteDirectory).not.toHaveBeenCalled();
  act(() => model.result.current.cancelDirectory("beta"));
  await second;
});
it("hiding the resident workspace cancels its undispatched picker and rejects its late selection", async () => {
  const f = fixture();
  const model = renderHook((props) => useRemoteWorkspaceModel(props), { initialProps: { ...f.props, visible: true } });
  let choosing!: Promise<void>;
  act(() => {
    choosing = model.result.current.chooseDirectory("same");
  });
  const old = model.result.current.directoryFor!;
  model.rerender({ ...f.props, visible: false });
  await choosing;
  expect(model.result.current.directoryFor).toBeUndefined();
  act(() =>
    model.result.current.selectDirectory(old, {
      ...f.props.workspace.target,
      path: "/late",
      selectionId: "grant",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }),
  );
  expect(f.bridge.changeRemoteDirectory).not.toHaveBeenCalled();
});

it("issues one dock token for a local selection and its parent echo, but accepts a later explicit same-ID navigation", () => {
  const f = fixture();
  const view = renderHook(() => {
    const [requested, setRequested] = useState<{ conversationId?: string; nonce: number }>({ nonce: 0 });
    const model = useRemoteWorkspaceModel({
      ...f.props,
      requestedGroup: requested,
      onSelectConversation: (id) => setRequested({ conversationId: id, nonce: 0 }),
    });
    return { model, external: () => setRequested({ conversationId: "beta", nonce: 1 }) };
  });
  const before = view.result.current.model.dockRequest.nonce;
  act(() => view.result.current.model.setConversationId("beta"));
  expect(view.result.current.model.dockRequest).toEqual({ conversationId: "beta", nonce: before + 1 });
  // Selecting the already-routed ID must not leave an unconsumable echo marker.
  act(() => view.result.current.model.setConversationId("beta"));
  expect(view.result.current.model.dockRequest).toEqual({ conversationId: "beta", nonce: before + 2 });
  act(() => view.result.current.external());
  expect(view.result.current.model.dockRequest).toEqual({ conversationId: "beta", nonce: before + 3 });
});

it("uses the existing Worker directory grant to open a blank independent first-send draft", async () => {
  const f = fixture();
  const view = renderHook(() => useRemoteWorkspaceModel(f.props));
  let picking!: Promise<void>;
  act(() => {
    picking = view.result.current.chooseDirectory("same");
  });
  const picker = view.result.current.directoryFor!;
  await act(async () => {
    view.result.current.selectDirectory(picker, {
      ...f.props.workspace.target,
      path: "/new-directory",
      selectionId: "new-grant",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    await picking;
  });
  const result = view.result.current;
  const draft = result.quickAdapter.quick.getState().drafts.get(result.quickDraftKey);
  expect(result.panel).toBe("new-conversation");
  expect(draft).toMatchObject({ sourceConversationId: "same", agentId: "a", cwd: "/new-directory", text: "" });
  expect(draft?.conversationId).not.toBe("same");
  expect(draft?.projectId).toBeUndefined();
  expect(f.bridge.changeRemoteDirectory).not.toHaveBeenCalled();
  expect(f.bridge.startRemoteConversation).not.toHaveBeenCalled();
});

it("opens an independent member private draft in a cold Worker with only group conversations", () => {
  const f = fixture();
  const { client, workspace } = f.props;
  const adapter = client.quickAdapter(workspace.target);
  client.syncQuickConnections();
  const draftId = adapter.quick.beginPrivateInDirectory("a", "/g");
  const requestedGroup = { draftId, instanceId: workspace.target.instanceId, nonce: 0 };
  const remote = {
    ...workspace,
    snapshot: {
      ...workspace.snapshot,
      conversations: workspace.snapshot.conversations.filter((entry) => entry.purpose),
    },
  };
  const view = renderHook((props) => useRemoteWorkspaceModel(props), {
    initialProps: { ...f.props, workspace: remote, requestedGroup },
  });
  expect(view.result.current.panel).toBe("new-conversation");
  expect(view.result.current.quickDraftKey).toBe(draftId);
  const draft = view.result.current.quickAdapter.quick.getState().drafts.get(draftId);
  expect(draft).toMatchObject({ agentId: "a", cwd: "/g", text: "" });
  expect(draft?.sourceConversationId).toBeUndefined();
  expect(draft?.projectId).toBeUndefined();
  expect(draft?.conversationId).not.toBe("dedicated");
  expect(f.bridge.startRemoteConversation).not.toHaveBeenCalled();
  view.rerender({
    ...f.props,
    workspace: remote,
    requestedGroup: { ...requestedGroup, instanceId: "another-instance" },
  });
  expect(view.result.current.panel).toBe("conversation");
  expect(f.bridge.startRemoteConversation).not.toHaveBeenCalled();
});
