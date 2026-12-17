import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { emptySnapshot, makeBridge, makeDevicesClient } from "../../test-bridge";
import { RemoteWorkspace } from "../devices/workspace";
import { ExecutionPreferencesSources } from "./sources";
afterEach(cleanup);
it("remote production menu saves only to the captured target and disappears when its resident workspace hides", async () => {
  const { bridge } = makeBridge();
  const target = { hostId: "worker-a", instanceId: "instance-a" };
  const devices = makeDevicesClient(bridge, { hostId: "worker-a", instanceId: "instance-a" });
  vi.spyOn(devices, "workspaceRead").mockImplementation(async (_, read) => read());
  vi.spyOn(devices, "mutation").mockImplementation(async (_, call) => (await call()).result);
  vi.spyOn(devices, "getSnapshot").mockReturnValue({
    ...devices.getSnapshot(),
    states: {
      [target.hostId]: {
        hostId: target.hostId,
        phase: "connected",
        runtime: { instanceId: target.instanceId } as never,
      },
    },
    connections: { [target.hostId]: 1 },
  });
  const sources = new ExecutionPreferencesSources(bridge, devices);
  sources.connectPrimary({ status: "ready", instanceId: "primary" });
  const snapshot = {
    ...emptySnapshot(),
    agents: [{ id: "a", name: "Worker", engine: "codex" }],
    conversations: [
      {
        id: "c",
        agentId: "a",
        cwd: "/tmp",
        title: "Remote",
        executionPreferences: { revision: 0, model: null, reasoningEffort: null },
      },
    ],
  };
  bridge.remoteConversationExecutionPreferences.mockResolvedValue({ revision: 0, model: null, reasoningEffort: null });
  bridge.saveRemoteConversationExecutionPreferences.mockImplementation(
    async (input) =>
      ({
        result: {
          state: "accepted",
          intent: {
            id: input.id,
            conversationId: input.conversationId,
            expectedRevision: input.expectedRevision,
            model: input.model,
            reasoningEffort: input.reasoningEffort,
          },
          applied: { revision: 1, model: input.model, reasoningEffort: input.reasoningEffort },
        },
      }) as never,
  );
  const release = vi.fn();
  const props = {
    client: devices,
    workspace: { target, snapshot, profiles: [], bindings: { a: "p" } },
    connected: true,
    connectionGeneration: 1,
    writable: true,
    busy: false,
    pollPaused: () => {},
    requestedGroup: { conversationId: "c", nonce: 0 },
    executionPreferencesSources: sources,
    preparePresentation: async () => release,
  };
  const view = render(<RemoteWorkspace {...props} />);
  fireEvent.click(await screen.findByRole("button", { name: "模型与推理设置" }));
  fireEvent.keyDown(await screen.findByLabelText("模型来源"), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: "手动输入模型 ID" }));
  fireEvent.change(screen.getByLabelText("模型 ID"), { target: { value: "remote/custom" } });
  fireEvent.click(screen.getByRole("button", { name: "应用于会话" }));
  await waitFor(() => expect(bridge.saveRemoteConversationExecutionPreferences).toHaveBeenCalledOnce());
  expect(bridge.saveRemoteConversationExecutionPreferences.mock.calls[0]![0]).toMatchObject({
    ...target,
    conversationId: "c",
    model: "remote/custom",
    reasoningEffort: null,
  });
  expect(bridge.saveConversationExecutionPreferences).not.toHaveBeenCalled();
  expect(bridge.sendRemoteMessage).not.toHaveBeenCalled();
  view.rerender(<RemoteWorkspace {...props} visible={false} />);
  expect(screen.queryByLabelText("模型 ID")).toBeNull();
  expect(release).toHaveBeenCalledOnce();
});
