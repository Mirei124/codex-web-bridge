import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useRemoteWorkspaceModel } from "./workspace-model";
import { DevicesClient } from "./client";
import { emptySnapshot, makeBridge } from "../../test-bridge";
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
      client: new DevicesClient(bridge),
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
