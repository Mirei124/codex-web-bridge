import { composerText, replaceComposerText } from "../../test-composer";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  render(<RemoteWorkspace {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "新建会话" }));
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  try {
    replaceComposerText(await screen.findByLabelText("第一条消息"), "Discarded remote draft");
    fireEvent.keyDown(screen.getByRole("button", { name: "新会话更多操作" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "丢弃草稿" }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(bridge.startRemoteConversation).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByLabelText("第一条消息")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "新建会话" }));
  } finally {
    confirm.mockRestore();
  }
  const first = await screen.findByLabelText("第一条消息");
  expect(composerText(first)).toBe("");
  const directory = screen.getByRole("button", { name: "选择工作目录" });
  expect(screen.getByRole("textbox", { name: /工作目录/ })).toHaveValue("/worker/default");
  expect(directory).toHaveAccessibleDescription("工作目录 · 远端 · worker");
  expect(directory.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  replaceComposerText(first, "atomic worker first");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeEnabled());
  fireEvent.keyDown(first, { key: "Enter", isComposing: true });
  expect(bridge.startRemoteConversation).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "发送并开始会话" }));
  replaceComposerText(first, "later draft");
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
  fireEvent.click(screen.getByRole("button", { name: "默认设置" }));
  expect(screen.queryByRole("option", { name: "First" })).not.toBeInTheDocument();
  ack.resolve({ result: receipt } as never);
  await waitFor(() => expect(screen.getByRole("heading", { name: "工作台默认设置" })).toBeInTheDocument());
  fireEvent.change(screen.getByLabelText("远端 Agent"), { target: { value: "a" } });
  await screen.findByRole("option", { name: "First" });
  fireEvent.change(screen.getByLabelText("远端会话"), { target: { value: conversation.id } });
  fireEvent.keyDown(await screen.findByRole("button", { name: "会话更多操作" }), { key: "Enter" });
  expect(await screen.findByRole("menuitem", { name: "修改名称" })).not.toHaveAttribute("aria-disabled", "true");
  expect(composerText(screen.getByRole("textbox", { name: /消息/ }))).toBe("later draft");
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

it("starts a Worker project draft at the Worker project directory and keeps the chosen Agent", async () => {
  const { bridge } = makeBridge();
  const target = { hostId: "worker", instanceId: "worker-instance" };
  const devices = makeDevicesClient(bridge, target);
  vi.spyOn(devices, "workspaceRead").mockImplementation(async (_, read) => read());
  vi.spyOn(devices, "mutation").mockImplementation(async (_, send) => (await send()).result);
  const project = {
    id: "worker-project",
    name: "Worker project",
    cwd: "/worker/project",
    archived: false,
    revision: 1,
  };
  bridge.remoteProjects.mockResolvedValue([project]);
  bridge.remoteWorkbenchPreferences.mockResolvedValue({
    preferences: { revision: 2, defaultAgentId: "default", defaultCwd: "/worker/default", onboardingHandled: true },
    nativeDefaults: {} as never,
  });
  bridge.remoteAgentEngineConfiguration.mockImplementation(async ({ agentId }) => ({
    agentId,
    configurationId: "profile",
  }));
  const snapshot = emptySnapshot();
  snapshot.projects = [project];
  snapshot.agents = [
    { id: "default", engine: "codex", name: "Worker default" },
    { id: "selected", engine: "codex", name: "Worker chosen" },
  ];
  const props = {
    client: devices,
    workspace: { target, snapshot, profiles: [], bindings: {} },
    connected: true,
    writable: true,
    busy: false,
    connectionGeneration: 1,
    pollPaused: vi.fn(),
  };
  const view = render(<RemoteWorkspace {...props} />);
  fireEvent.change(screen.getByLabelText("远端 Agent"), { target: { value: "selected" } });
  fireEvent.click(screen.getByRole("button", { name: "项目" }));
  fireEvent.click(await screen.findByRole("button", { name: "Worker project" }));
  fireEvent.click(await screen.findByRole("button", { name: "项目中新建会话" }));
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  try {
    replaceComposerText(await screen.findByLabelText("第一条消息"), "Discarded Worker draft");
    fireEvent.keyDown(screen.getByRole("button", { name: "新会话更多操作" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "丢弃草稿" }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(bridge.startRemoteConversation).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "项目中新建会话" }));
    expect(composerText(await screen.findByLabelText("第一条消息"))).toBe("");
  } finally {
    confirm.mockRestore();
  }
  const path = await screen.findByRole("textbox", { name: /工作目录/ });
  expect(path).toHaveValue("/worker/project");
  expect(
    within(screen.getByRole("radiogroup", { name: "Agent" })).getByRole("radio", {
      name: "Worker chosen · Codex",
      checked: true,
    }),
  ).toBeVisible();
  fireEvent.change(path, { target: { value: "/worker/manual" } });
  bridge.selectRemoteDirectory.mockRejectedValueOnce(Object.assign(Error("目录不存在"), { statusCode: 400 }));
  bridge.selectRemoteDirectory.mockResolvedValue({
    ...target,
    selectionId: "manual-grant",
    path: "/worker/manual",
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  replaceComposerText(screen.getByLabelText("第一条消息"), "Worker project first");
  const archived = { ...project, archived: true, revision: 2 };
  bridge.remoteProjects.mockResolvedValue([archived]);
  view.rerender(
    <RemoteWorkspace
      {...props}
      workspace={{
        ...props.workspace,
        snapshot: { ...snapshot, projects: [archived] },
      }}
    />,
  );
  expect(await screen.findByText("Worker project · 已归档")).toBeVisible();
  expect(composerText(screen.getByLabelText("第一条消息"))).toBe("Worker project first");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "发送并开始会话" }));
  expect(await screen.findByText("目录不存在")).toBeVisible();
  expect(path).toHaveValue("/worker/manual");
  expect(bridge.startRemoteConversation).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "发送并开始会话" }));
  await waitFor(() => expect(bridge.startRemoteConversation).toHaveBeenCalledOnce());
  expect(bridge.selectRemoteDirectory).toHaveBeenCalledWith({ ...target, path: "/worker/manual" });
  const input = bridge.startRemoteConversation.mock.calls[0][0];
  expect(input).toMatchObject({
    ...target,
    agentId: "selected",
    projectId: project.id,
    input: "Worker project first",
    selectionId: "manual-grant",
  });
  expect(input).not.toHaveProperty("preferencesRevision");
  expect(input).not.toHaveProperty("cwd");
  expect(bridge.chooseDirectory).not.toHaveBeenCalled();
  expect(bridge.createRemoteConversation).not.toHaveBeenCalled();
});

it("moves a Worker conversation only on its own device through the normal conversation menu", async () => {
  const { bridge } = makeBridge();
  const target = { hostId: "worker", instanceId: "worker-instance" };
  const devices = makeDevicesClient(bridge, target);
  vi.spyOn(devices, "workspaceRead").mockImplementation(async (_, read) => read());
  const mutation = vi.spyOn(devices, "mutation").mockImplementation(async (_, call) => (await call()).result);
  const conversation = { id: "worker-moving", agentId: "a", cwd: "/worker/original", title: "Worker moving" };
  const snapshot = {
    ...emptySnapshot(),
    conversations: [conversation],
    projects: [
      { id: "worker-project", name: "Worker destination", cwd: "/worker/other", archived: false, revision: 1 },
      { id: "retired", name: "Archived Worker project", cwd: "/worker/retired", archived: true, revision: 1 },
    ],
    agents: [{ id: "a", engine: "codex" as const, name: "Worker Agent" }],
  };
  bridge.remoteAgentEngineConfiguration.mockResolvedValue({ agentId: "a", configurationId: "config" });
  bridge.moveRemoteConversationProject.mockImplementation(
    async (input) =>
      ({
        result: {
          ...conversation,
          projectId: input.projectId ?? undefined,
          projectRevision: input.expectedRevision + 1,
        },
      }) as Awaited<ReturnType<typeof bridge.moveRemoteConversationProject>>,
  );
  render(
    <RemoteWorkspace
      client={devices}
      workspace={{ target, snapshot, profiles: [], bindings: { a: "config" } }}
      connected
      writable
      busy={false}
      connectionGeneration={1}
      pollPaused={vi.fn()}
    />,
  );
  fireEvent.change(await screen.findByLabelText("远端会话"), { target: { value: conversation.id } });
  fireEvent.keyDown(await screen.findByRole("button", { name: "会话更多操作" }), { key: "Enter" });
  expect(screen.queryByRole("menuitem", { name: /Archived Worker project/ })).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole("menuitem", { name: "移入项目 · Worker destination" }));
  await waitFor(() =>
    expect(bridge.moveRemoteConversationProject).toHaveBeenCalledExactlyOnceWith({
      ...target,
      requestId: expect.any(String),
      conversationId: conversation.id,
      projectId: "worker-project",
      expectedRevision: 0,
    }),
  );
  expect(bridge.moveConversationProject).not.toHaveBeenCalled();
  expect(bridge.changeRemoteDirectory).not.toHaveBeenCalled();
  expect(mutation.mock.calls[0]?.[2]).toMatchObject({ action: "moveConversationProject" });
});
