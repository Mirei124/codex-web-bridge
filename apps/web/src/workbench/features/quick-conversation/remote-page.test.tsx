import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ConversationStartInput, ConversationStartReceipt } from "@cwb/runtime-core";
import { RemoteWorkspace } from "../devices/workspace";
import { makeBridge, emptySnapshot, deferred, makeDevicesClient } from "../../test-bridge";
afterEach(cleanup);
it("worker actual controls load device defaults, submit atomically, retain delayed typing and offer rename", async () => {
  const { bridge } = makeBridge();
  const target = { hostId: "worker", instanceId: "worker-instance" };
  const defaults = { revision: 7, defaultAgentId: "a", defaultCwd: "/worker/default", onboardingHandled: true };
  bridge.remoteWorkbenchPreferences.mockResolvedValue({ preferences: defaults, nativeDefaults: {} as never });
  bridge.remoteAgentEngineConfiguration.mockResolvedValue({ agentId: "a", configurationId: "config" });
  const devices = makeDevicesClient(bridge, { hostId: "worker", instanceId: "worker-instance" });
  vi.spyOn(devices, "workspaceRead").mockImplementation(async (_, call) => call());
  vi.spyOn(devices, "mutation").mockImplementation(async (_, call) => (await call()).result);
  const snapshot = { ...emptySnapshot(), agents: [{ id: "a", name: "Worker agent", engine: "codex" as const }] };
  snapshot.engines = [{ ...snapshot.engines[0], id: "codex", available: true }];
  const ack = deferred<Awaited<ReturnType<typeof bridge.startRemoteConversation>>>();
  bridge.startRemoteConversation.mockReturnValue(ack.promise);
  const workspace = { target, snapshot, profiles: [], bindings: { a: "config" } };
  const props = {
    client: devices,
    workspace,
    connected: true,
    connectionGeneration: 1,
    writable: true,
    busy: false,
    pollPaused: () => {},
  };
  const view = render(<RemoteWorkspace {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "新建会话" }));
  const first = await screen.findByLabelText("第一条消息");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeEnabled());
  const directory = screen.getByRole("button", { name: "选择工作目录" });
  expect(directory).toHaveTextContent("/worker/default");
  expect(directory).toHaveAccessibleDescription("工作目录 · 远端 · worker /worker/default");
  expect(directory.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.change(first, { target: { value: "atomic worker first" } });
  fireEvent.keyDown(first, { key: "Enter", isComposing: true });
  expect(bridge.startRemoteConversation).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "发送并开始会话" }));
  fireEvent.change(first, { target: { value: "later draft" } });
  await waitFor(() => expect(bridge.startRemoteConversation).toHaveBeenCalledTimes(1));
  const input = bridge.startRemoteConversation.mock.calls[0][0];
  expect(input).toMatchObject({ ...target, requestId: input.id, preferencesRevision: 7, agentId: "a" });
  expect(input).not.toHaveProperty("cwd");
  const conversation = {
    id: input.conversationId,
    agentId: "a",
    cwd: defaults.defaultCwd,
    title: "First",
    titleRevision: 0,
  };
  const receipt: ConversationStartReceipt = {
    state: "accepted",
    intent: input as ConversationStartInput,
    resolved: conversation,
    conversation,
    execution: {
      id: input.executionId,
      conversationId: input.conversationId,
      agentId: "a",
      input: input.input,
      status: "queued",
      attempts: 0,
    },
  };
  view.rerender(
    <RemoteWorkspace
      {...props}
      workspace={{ ...workspace, snapshot: { ...snapshot, conversations: [conversation] } }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "默认设置" }));
  ack.resolve({ result: receipt } as never);
  await waitFor(() => expect(screen.getByRole("heading", { name: "工作台默认设置" })).toBeInTheDocument());
  fireEvent.change(screen.getByLabelText("远端 Agent"), { target: { value: "a" } });
  fireEvent.change(screen.getByLabelText("远端会话"), { target: { value: conversation.id } });
  expect(await screen.findByRole("button", { name: "修改名称" })).toBeEnabled();
  expect(screen.getByRole("textbox", { name: /消息/ })).toHaveValue("later draft");
  expect(bridge.createRemoteConversation).not.toHaveBeenCalled();
  expect(bridge.sendRemoteMessage).not.toHaveBeenCalled();
});

it("restores a scoped remote conversation once and preserves the chosen panel during later snapshot reads", async () => {
  const { bridge } = makeBridge();
  const client = makeDevicesClient(bridge, { hostId: "worker", instanceId: "worker-instance" });
  vi.spyOn(client, "workspaceRead").mockImplementation(async (_, read) => read());
  const snapshot = {
    ...emptySnapshot(),
    agents: [{ id: "a", name: "Worker", engine: "codex" }],
    conversations: [{ id: "c", agentId: "a", cwd: "/worker", title: "Scoped" }],
  };
  const workspace = { target: { hostId: "worker", instanceId: "instance" }, snapshot, profiles: [], bindings: {} };
  const props = {
    client,
    workspace,
    connected: true,
    connectionGeneration: 1,
    writable: true,
    busy: false,
    pollPaused: () => {},
    requestedGroup: { conversationId: "c", nonce: 0 },
  };
  const view = render(<RemoteWorkspace {...props} />);
  await waitFor(() => expect(screen.getByLabelText("远端会话")).toHaveValue("c"));
  expect(screen.getByLabelText("远端 Agent")).toHaveValue("a");
  fireEvent.click(screen.getByRole("button", { name: "默认设置" }));
  await screen.findByRole("heading", { name: "工作台默认设置" });
  view.rerender(
    <RemoteWorkspace
      {...props}
      requestedGroup={{ ...props.requestedGroup }}
      workspace={{ ...workspace, snapshot: { ...snapshot, conversations: [...snapshot.conversations] } }}
    />,
  );
  expect(screen.getByRole("heading", { name: "工作台默认设置" })).toBeVisible();
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
});
