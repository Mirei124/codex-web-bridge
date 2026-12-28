import { composerText, replaceComposerText } from "../../test-composer";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Actions, DockLocation } from "flexlayout-react";
import { RemoteWorkspace } from "./workspace";
import { conversationDock } from "../../layout/conversation-dock";
import { dockGroups } from "../../layout/dock-model";
import { remoteSourceKey } from "./source-scope";
import { deferred, emptySnapshot, makeBridge, makeDevicesClient } from "../../test-bridge";
import type { StoredExecution } from "@cwb/runtime-core";
import {
  latestOffset,
  mockReadingGeometry,
  mockVisibleReplies,
  readingHistory,
  readRound,
} from "../messages/reading-test-fixture";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function fixture(executions: StoredExecution[] = []) {
  const target = { hostId: "worker", instanceId: "instance" },
    f = makeBridge(),
    client = makeDevicesClient(f.bridge, target);
  const snapshot = {
    ...emptySnapshot(),
    executions,
    agents: [
      { id: "a", name: "Agent A", engine: "codex" as const },
      { id: "b", name: "Agent B", engine: "codex" as const },
    ],
    conversations: [
      { id: "one", agentId: "a", cwd: "/one", title: "One" },
      { id: "two", agentId: "b", cwd: "/two", title: "Two" },
    ],
  };
  f.bridge.remoteAgentEngineConfiguration.mockImplementation(async (input) => ({
    agentId: input.agentId,
    configurationId: input.agentId + "-profile",
  }));
  const props = {
    client,
    workspace: { target, snapshot, profiles: [], bindings: {} },
    connected: true,
    connectionGeneration: 1,
    writable: true,
    busy: false,
    pollPaused: vi.fn(),
  };
  const view = render(<RemoteWorkspace {...props} />);
  const choose = (id: string) => fireEvent.change(screen.getByLabelText("远端会话"), { target: { value: id } });
  const dock = conversationDock(
    client,
    JSON.stringify(["remote", remoteSourceKey({ ...target, primaryInstanceId: "test-runtime" })]),
  );
  return { ...f, client, props, view, choose, dock };
}
it("adds a Worker knowledge reference to the selected ordinary draft and reads history through that Worker", async () => {
  const id = "运行 手册/版本.二";
  const path = `${id}.md`;
  const f = fixture([
    {
      id: "prior",
      agentId: "b",
      conversationId: "two",
      input: "older",
      attempts: 1,
      status: "completed",
      knowledgeReferences: [path],
    },
  ]);
  const document = {
    id,
    title: "Worker 知识",
    path: `/worker/knowledge/${path}`,
    hash: "a".repeat(64),
    text: "# 旧内容",
  };
  f.bridge.remoteKnowledgeList.mockResolvedValue({
    root: "/worker/knowledge",
    query: "",
    documents: [{ ...document, excerpt: "" }],
    diagnostics: [],
    total: 1,
    matched: 1,
    offset: 0,
    limit: 20,
    hasMore: false,
  });
  f.bridge.remoteKnowledgeDocument.mockResolvedValue(document);
  fireEvent.click(screen.getByRole("button", { name: "知识库" }));
  fireEvent.click(await screen.findByRole("button", { name: "引用到会话" }));
  fireEvent.change(screen.getByRole("combobox", { name: "同设备目标会话" }), { target: { value: "two" } });
  fireEvent.click(screen.getByRole("button", { name: "添加知识库引用" }));
  await screen.findByRole("heading", { name: "Two" });
  const send = screen.getByRole("button", { name: "发送" });
  await waitFor(() => expect(send).toBeEnabled());
  fireEvent.click(send);
  await waitFor(() =>
    expect(f.bridge.sendRemoteMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        hostId: "worker",
        instanceId: "instance",
        execution: expect.objectContaining({ conversationId: "two", input: "", knowledgeReferences: [path] }),
      }),
    ),
  );
  f.bridge.remoteKnowledgeDocument.mockResolvedValue({ ...document, text: "# 最新 Worker 版本" });
  fireEvent.click(screen.getByRole("button", { name: `打开知识库引用 · ${path}` }));
  expect(await screen.findByRole("heading", { name: "最新 Worker 版本" })).toBeVisible();
  expect(f.bridge.remoteKnowledgeDocument).toHaveBeenLastCalledWith({
    hostId: "worker",
    instanceId: "instance",
    documentId: id,
  });
  expect(f.bridge.knowledgeDocument).not.toHaveBeenCalled();
  expect(f.bridge.sendMessage).not.toHaveBeenCalled();
});

it("lists pins from the current Worker conversation and adds only the selected document", async () => {
  const f = fixture();
  f.bridge.remoteKnowledgeList.mockResolvedValue({
    root: "/worker/knowledge",
    query: "",
    diagnostics: [],
    total: 1,
    matched: 1,
    offset: 0,
    limit: 20,
    hasMore: false,
    documents: [
      {
        id: "远端",
        title: "远端固定文档",
        path: "/worker/knowledge/远端.md",
        hash: "a".repeat(64),
        excerpt: "",
        sources: ["agent", "global"],
      },
    ],
  });
  f.choose("two");
  await screen.findByRole("heading", { name: "Two" });
  fireEvent.click(screen.getByRole("button", { name: "引用已固定知识" }));
  const item = await screen.findByRole("button", { name: /远端固定文档/ });
  expect(item).toHaveTextContent("当前 Agent · 设备全局");
  expect(f.bridge.remoteKnowledgeList).toHaveBeenCalledWith({
    hostId: "worker",
    instanceId: "instance",
    conversationId: "two",
    query: "",
    offset: 0,
    limit: 20,
  });
  expect(f.bridge.knowledgeList).not.toHaveBeenCalled();
  expect(f.bridge.sendRemoteMessage).not.toHaveBeenCalled();
  fireEvent.click(item);
  expect(await screen.findByRole("button", { name: "移除知识库引用 远端.md" })).toBeVisible();
});

it("two visible remote panes read their own binding and keep independent drafts through close/reopen", async () => {
  const f = fixture();
  f.choose("one");
  await waitFor(() => expect(screen.getByRole("textbox", { name: "消息" })).toHaveAttribute("contenteditable", "true"));
  replaceComposerText(screen.getByRole("textbox", { name: "消息" }), "one draft");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送" })).toBeEnabled());
  f.choose("two");
  await screen.findByRole("heading", { name: "Two" });
  replaceComposerText(screen.getByRole("textbox", { name: "消息" }), "two draft");
  act(() =>
    f.dock.model.doAction(
      Actions.moveNode(
        f.dock.panelId("one", "conversation"),
        dockGroups(f.dock.model)[0]!.getId(),
        DockLocation.RIGHT,
        -1,
      ),
    ),
  );
  await waitFor(() =>
    expect(screen.getAllByRole("button", { name: "发送" }).every((button) => !button.hasAttribute("disabled"))).toBe(
      true,
    ),
  );
  expect(screen.getAllByRole("textbox", { name: "消息" })).toHaveLength(2);
  for (const [title, draft] of [
    ["One", "one draft"],
    ["Two", "two draft"],
  ])
    expect(
      composerText(
        within(
          screen.getByRole("heading", { name: title }).closest(".conversation-view")! as HTMLElement,
        ).getByLabelText("消息"),
      ),
    ).toBe(draft);
  expect(f.bridge.remoteAgentEngineConfiguration.mock.calls.map(([input]) => input.agentId)).toEqual(
    expect.arrayContaining(["a", "b"]),
  );
  act(() => f.dock.model.doAction(Actions.deleteTab(f.dock.panelId("one", "conversation"))));
  f.choose("one");
  await screen.findByRole("heading", { name: "One" });
  expect(composerText(screen.getByRole("textbox", { name: "消息" }))).toBe("one draft");
  expect(f.bridge.sendRemoteMessage).not.toHaveBeenCalled();
});
it("keeps an offline Worker's ordinary draft while switching tabs and discards it on close", async () => {
  const f = fixture();
  f.choose("one");
  await waitFor(() => expect(screen.getByRole("textbox", { name: "消息" })).toHaveAttribute("contenteditable", "true"));
  replaceComposerText(screen.getByRole("textbox", { name: "消息" }), "online Worker draft");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送" })).toBeEnabled());
  f.view.rerender(<RemoteWorkspace {...f.props} connected={false} />);
  const message = screen.getByRole("textbox", { name: "消息" });
  expect(message).toHaveAttribute("contenteditable", "true");
  replaceComposerText(message, "offline Worker draft");
  expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
  f.choose("two");
  expect(composerText(await screen.findByRole("textbox", { name: "消息" }))).toBe("");
  f.choose("one");
  expect(composerText(await screen.findByRole("textbox", { name: "消息" }))).toBe("offline Worker draft");
  fireEvent.click(within(screen.getByRole("tab", { name: "One" })).getByTitle("关闭标签"));
  expect(screen.queryByRole("tab", { name: "One" })).not.toBeInTheDocument();
  f.choose("one");
  const reopened = await screen.findByRole("textbox", { name: "消息" });
  expect(composerText(reopened)).toBe("");
  replaceComposerText(reopened, "edited before reconnect");
  f.view.rerender(<RemoteWorkspace {...f.props} connectionGeneration={2} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "发送" })).toBeEnabled());
  expect(composerText(screen.getByRole("textbox", { name: "消息" }))).toBe("edited before reconnect");
  expect(f.bridge.sendRemoteMessage).not.toHaveBeenCalled();
});
it("rechecks a visible Worker conversation only when its binding changes and ignores late replies", async () => {
  const f = fixture();
  const update = (a: string | null, b = "b-profile") =>
    f.view.rerender(<RemoteWorkspace {...f.props} workspace={{ ...f.props.workspace, bindings: { a, b } }} />);
  update("a-profile");
  f.choose("one");
  const message = await screen.findByRole("textbox", { name: "消息" });
  replaceComposerText(message, "待发送草稿");
  const send = screen.getByRole("button", { name: "发送" });
  await waitFor(() => expect(send).toBeEnabled());
  expect(f.bridge.remoteAgentEngineConfiguration).toHaveBeenCalledTimes(1);
  update("a-profile");
  update("a-profile", "other-profile");
  expect(f.bridge.remoteAgentEngineConfiguration).toHaveBeenCalledTimes(1);
  expect(send).toBeEnabled();

  f.bridge.remoteAgentEngineConfiguration.mockResolvedValueOnce({ agentId: "a", configurationId: null });
  update(null);
  expect(send).toBeDisabled();
  await screen.findByText("此Agent尚未选择连接配置。");
  expect(composerText(message)).toBe("待发送草稿");

  const late = deferred<{ agentId: string; configurationId: string | null }>();
  const latest = deferred<{ agentId: string; configurationId: string | null }>();
  f.bridge.remoteAgentEngineConfiguration.mockReturnValueOnce(late.promise).mockReturnValueOnce(latest.promise);
  update("temporary-profile");
  await waitFor(() => expect(f.bridge.remoteAgentEngineConfiguration).toHaveBeenCalledTimes(3));
  update("new-profile");
  await act(async () => late.resolve({ agentId: "a", configurationId: "temporary-profile" }));
  await waitFor(() => expect(f.bridge.remoteAgentEngineConfiguration).toHaveBeenCalledTimes(4));
  expect(send).toBeDisabled();
  expect(composerText(message)).toBe("待发送草稿");
  await act(async () => latest.resolve({ agentId: "a", configurationId: "new-profile" }));
  await waitFor(() => expect(send).toBeEnabled());
  expect(composerText(message)).toBe("待发送草稿");
  update("new-profile");
  expect(f.bridge.remoteAgentEngineConfiguration).toHaveBeenCalledTimes(4);
  expect(f.bridge.sendRemoteMessage).not.toHaveBeenCalled();
});
it("poll title changes do not reopen closed remote tabs; explicit same-ID navigation does", async () => {
  const f = fixture();
  f.choose("one");
  await screen.findByRole("heading", { name: "One" });
  act(() => f.dock.model.doAction(Actions.deleteTab(f.dock.panelId("one", "conversation"))));
  await screen.findByText(/没有打开的标签/);
  f.view.rerender(
    <RemoteWorkspace
      {...f.props}
      workspace={{
        ...f.props.workspace,
        snapshot: {
          ...f.props.workspace.snapshot,
          conversations: f.props.workspace.snapshot.conversations.map((c) => ({
            ...c,
            title: c.id === "one" ? "One renamed" : c.title,
          })),
        },
      }}
    />,
  );
  expect(f.dock.model.getNodeById(f.dock.panelId("one", "conversation"))).toBeUndefined();
  expect(screen.getByText(/没有打开的标签/)).toBeInTheDocument();
  f.choose("one");
  await screen.findByRole("heading", { name: "One renamed" });
  expect(f.bridge.sendRemoteMessage).not.toHaveBeenCalled();
});
it("keeps the recovery-only remote stop entry usable without enabling ordinary send", async () => {
  const f = fixture();
  act(() =>
    f.client.connectPrimary({
      status: "failed",
      instanceId: "test-runtime",
      serviceOnline: true,
      remoteRecoveryOnly: true,
    }),
  );
  f.bridge.cancelRemoteExecution.mockImplementation(async (input) => ({
    state: f.client.getSnapshot().states.worker!,
    operation: {
      hostId: "worker",
      instanceId: "instance",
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
      agentId: "a",
      conversationId: "one",
      input: "original",
      status: "cancelled",
      attempts: 1,
    },
  }));
  f.view.rerender(
    <RemoteWorkspace
      {...f.props}
      writable={false}
      workspace={{
        ...f.props.workspace,
        snapshot: {
          ...f.props.workspace.snapshot,
          executions: [
            { id: "running", agentId: "a", conversationId: "one", input: "original", status: "running", attempts: 1 },
          ],
        },
      }}
    />,
  );
  f.choose("one");
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "消息" })).toHaveAttribute("contenteditable", "false"),
  );
  expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "活动与审批" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "取消执行" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "取消执行" }));
  await waitFor(() => expect(f.bridge.cancelRemoteExecution).toHaveBeenCalledOnce());
  expect(f.bridge.sendRemoteMessage).not.toHaveBeenCalled();
});

it("consumes parent route echoes once while closing every tab across two groups", async () => {
  const target = { hostId: "worker", instanceId: "instance" },
    f = makeBridge(),
    client = makeDevicesClient(f.bridge, target);
  const snapshot = {
    ...emptySnapshot(),
    agents: [{ id: "a", engine: "codex" as const }],
    conversations: [
      { id: "one", agentId: "a", cwd: "/one", title: "One" },
      { id: "two", agentId: "a", cwd: "/two", title: "Two" },
    ],
  };
  function ParentRoute() {
    const [route, setRoute] = useState({ conversationId: "one", nonce: 0 });
    return (
      <RemoteWorkspace
        client={client}
        workspace={{ target, snapshot, profiles: [], bindings: {} }}
        connected
        writable
        connectionGeneration={1}
        busy={false}
        pollPaused={() => {}}
        requestedGroup={route}
        onSelectConversation={(id) => setRoute({ conversationId: id!, nonce: 0 })}
      />
    );
  }
  render(<ParentRoute />);
  await screen.findByRole("heading", { name: "One" });
  fireEvent.click(screen.getByRole("button", { name: "历史" }));
  fireEvent.click(screen.getByRole("tab", { name: "One" }));
  fireEvent.click(screen.getByRole("button", { name: "文件" }));
  fireEvent.change(screen.getByLabelText("远端会话"), { target: { value: "two" } });
  await screen.findByRole("heading", { name: "Two" });
  const dock = conversationDock(
    client,
    JSON.stringify(["remote", remoteSourceKey({ ...target, primaryInstanceId: "test-runtime" })]),
  );
  act(() =>
    dock.model.doAction(
      Actions.moveNode(dock.panelId("two", "conversation"), dockGroups(dock.model)[0]!.getId(), DockLocation.RIGHT, -1),
    ),
  );
  for (const [id, kind] of [
    ["one", "conversation"],
    ["one", "history"],
    ["one", "files"],
    ["two", "conversation"],
  ] as const) {
    act(() => dock.model.doAction(Actions.selectTab(dock.panelId(id, kind))));
    await act(async () => {}); // Flush the real parent route echo before the close.
    act(() => dock.model.doAction(Actions.deleteTab(dock.panelId(id, kind))));
    await act(async () => {});
  }
  await screen.findByText(/没有打开的标签/);
  expect(dockGroups(dock.model).flatMap((group) => group.getChildren())).toHaveLength(0);
  expect(f.bridge.sendRemoteMessage).not.toHaveBeenCalled();
});

it("opens the selected Worker Agent from a device route and resumes through that device", async () => {
  const f = fixture();
  const { target, snapshot } = f.props.workspace;
  const agents = snapshot.agents.map((value) => ({ ...value, manuallyPaused: value.id === "a" }));
  const workspace = { ...f.props.workspace, snapshot: { ...snapshot, agents } };
  const agent = { ...agents[0]!, manuallyPaused: false };
  f.bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: { ...snapshot, agents: [agent, agents[1]!] } });
  f.bridge.setRemoteAgentPaused.mockImplementation(async (input) => ({
    state: {
      hostId: target.hostId,
      phase: "connected",
      runtime: { role: "worker", instanceId: target.instanceId, phase: "ready", healthy: true, cron: "suspended" },
    },
    operation: {
      ...target,
      requestId: input.requestId,
      action: "setAgentPaused",
      target: input.agentId,
      requestHash: "fixture",
      state: "accepted",
      createdAt: "now",
      updatedAt: "now",
    },
    result: agent,
  }));
  f.view.rerender(<RemoteWorkspace {...f.props} workspace={workspace} requestedGroup={{ agentId: "a", nonce: 1 }} />);
  fireEvent.keyDown(await screen.findByRole("button", { name: "Agent 更多操作" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "恢复 Agent" }));
  await waitFor(() =>
    expect(f.bridge.setRemoteAgentPaused).toHaveBeenCalledWith(
      expect.objectContaining({ ...target, agentId: "a", paused: false }),
    ),
  );
  expect(f.bridge.setAgentPaused).not.toHaveBeenCalled();
});

it("edits a Worker conversation tool list through the bound device and opens its resource library", async () => {
  const f = fixture();
  const { target, snapshot } = f.props.workspace;
  const skill = {
    id: "remote-skill",
    name: "Worker 阅读器",
    revision: 1,
    sourceRoot: "/worker/skill",
    kind: "skill" as const,
  };
  f.bridge.remoteSkills.mockResolvedValue([skill]);
  f.bridge.remoteAgentResources.mockResolvedValue({ agentId: "a", revision: 0, resourceIds: [] });
  f.bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot });
  f.bridge.selectRemoteAgentResources.mockImplementation(async (input) => ({
    state: {
      hostId: target.hostId,
      phase: "connected",
      runtime: { role: "worker", instanceId: target.instanceId, phase: "ready", healthy: true, cron: "suspended" },
    },
    operation: {
      ...target,
      requestId: input.requestId,
      action: "selectAgentResources",
      target: input.agentId,
      requestHash: "fixture",
      state: "accepted",
      createdAt: "now",
      updatedAt: "now",
    },
    result: { agentId: input.agentId, revision: input.expectedRevision + 1, resourceIds: input.resourceIds },
  }));
  f.choose("one");
  f.view.rerender(<RemoteWorkspace {...f.props} requestedGroup={{ view: "agent-settings", nonce: 1 }} />);
  fireEvent.click(await screen.findByRole("button", { name: /Agent A/ }));
  fireEvent.mouseDown(await screen.findByRole("tab", { name: "Skills 与 MCP" }), { button: 0 });
  const choice = await screen.findByRole("switch", { name: /Worker 阅读器/ });
  await waitFor(() => expect(choice).toBeEnabled());
  fireEvent.click(choice);
  expect(f.bridge.selectRemoteAgentResources).not.toHaveBeenCalled();
  const reads = f.bridge.remoteAgentResources.mock.calls.length;
  const catalog = f.bridge.remoteSkills.mock.calls.length;
  const reload = screen.getByRole("button", { name: "重新读取清单" });
  await waitFor(() => expect(reload).toBeEnabled());
  fireEvent.click(reload);
  await waitFor(() => {
    expect(f.bridge.remoteAgentResources.mock.calls.length).toBeGreaterThan(reads);
    expect(f.bridge.remoteSkills.mock.calls.length).toBeGreaterThan(catalog);
  });
  expect(choice).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "保存启用清单" }));
  expect(await screen.findByText("已保存，下轮启动时读取此清单。")).toBeVisible();
  expect(f.bridge.selectRemoteAgentResources).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      ...target,
      agentId: "a",
      expectedRevision: 0,
      resourceIds: [skill.id],
      requestId: expect.any(String),
    }),
  );
  expect(f.bridge.selectAgentResources).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "返回远端会话" }));
  fireEvent.click(await screen.findByRole("button", { name: "资源库" }));
  expect(await screen.findByRole("heading", { name: /的资源库/ })).toBeVisible();
});

it("keeps a Worker reading position through snapshots and separate dock tabs", async () => {
  mockReadingGeometry();
  const first = readingHistory("one", "a", 52);
  const second = readingHistory("two", "b", 52);
  const f = fixture([...first, ...second]);
  const workerRegion = () => screen.getByRole("region", { name: /会话消息.*One.*one/ });
  const round = () => within(workerRegion()).getByRole("article", { name: "第15轮消息" });
  f.choose("one");
  await screen.findByRole("heading", { name: "One" });
  expect(workerRegion().scrollTop).toBe(latestOffset(workerRegion()));
  readRound(workerRegion(), round());
  expect(round().getBoundingClientRect().top).toBe(-6);
  f.choose("two");
  await screen.findByRole("heading", { name: "Two" });
  f.view.rerender(
    <RemoteWorkspace
      {...f.props}
      workspace={{
        ...f.props.workspace,
        snapshot: {
          ...f.props.workspace.snapshot,
          executions: [
            ...first.map((item, index) =>
              index === 13 ? { ...item, output: "Expanding prior output ".repeat(10) } : item,
            ),
            ...second,
            { ...first.at(-1)!, id: "one-new", output: "New Worker message" },
          ],
        },
      }}
    />,
  );
  const other = screen.getByRole("region", { name: /会话消息.*Two.*two/ });
  expect(other.scrollTop).toBe(latestOffset(other));
  f.choose("one");
  await screen.findByRole("heading", { name: "One" });
  expect(round().getBoundingClientRect().top).toBe(-6);
  expect(within(workerRegion()).getByText("New Worker message")).toBeInTheDocument();
  act(() =>
    f.dock.model.doAction(
      Actions.moveNode(
        f.dock.panelId("one", "conversation"),
        dockGroups(f.dock.model)[0]!.getId(),
        DockLocation.RIGHT,
        -1,
      ),
    ),
  );
  await waitFor(() => expect(screen.getAllByRole("region", { name: /会话消息/ })).toHaveLength(2));
  expect(round().getBoundingClientRect().top).toBe(-6);
  fireEvent.click(within(workerRegion()).getByRole("button", { name: "加载更早消息" }));
  expect(within(workerRegion()).getAllByRole("article")).toHaveLength(53);
  expect(round().getBoundingClientRect().top).toBe(-6);
  const otherPane = screen.getByRole("region", { name: /会话消息.*Two.*two/ });
  expect(otherPane.scrollTop).toBe(latestOffset(otherPane));
  fireEvent.click(screen.getByRole("button", { name: "回到最新" }));
  expect(workerRegion().scrollTop).toBe(latestOffset(workerRegion()));
  expect(f.bridge.sendRemoteMessage).not.toHaveBeenCalled();
});

it("shows the Worker activity order and writes only the actually seen reply to its exact instance", async () => {
  const showReply = mockVisibleReplies();
  const f = fixture(readingHistory("one", "a", 1));
  const snapshot = f.props.workspace.snapshot;
  const workspace = {
    ...f.props.workspace,
    snapshot: {
      ...snapshot,
      conversations: [
        {
          ...snapshot.conversations[0]!,
          reading: { activitySequence: 3, readSequence: 0, reply: { sequence: 3, executionId: "one-round-1" } },
        },
        { ...snapshot.conversations[1]!, reading: { activitySequence: 4, readSequence: 0 } },
      ],
      executions: [
        ...snapshot.executions,
        {
          id: "blocked-two",
          conversationId: "two",
          agentId: "b",
          input: "Waiting",
          status: "configuration-blocked" as const,
          attempts: 0,
        },
      ],
      pending: [
        {
          conversationId: "one",
          executionId: "one-round-1",
          requestId: 1,
          method: "approval",
          params: {},
          state: "pending" as const,
        },
      ],
    },
  };
  f.view.rerender(<RemoteWorkspace {...f.props} workspace={workspace} connected={false} />);
  const options = within(screen.getByLabelText("远端会话")).getAllByRole("option");
  expect(options.map((item) => item.textContent)).toEqual(["选择会话", "Two · 待处理", "One · 未读 · 待处理"]);
  f.choose("one");
  await screen.findByRole("heading", { name: "One" });
  act(() => showReply("one-round-1"));
  expect(f.bridge.markConversationRead).not.toHaveBeenCalled();
  f.view.rerender(<RemoteWorkspace {...f.props} workspace={workspace} />);
  act(() => showReply("one-round-1"));
  await waitFor(() =>
    expect(f.bridge.markConversationRead).toHaveBeenCalledExactlyOnceWith({
      target: workspace.target,
      conversationId: "one",
      through: 3,
    }),
  );
  expect(
    within(screen.getByLabelText("远端会话")).getByRole("option", { name: /One.*未读.*待处理/ }),
  ).toBeInTheDocument();
});

it("orders Worker Agent groups by their newest activity and each group's sessions by activity", () => {
  const f = fixture();
  const { snapshot } = f.props.workspace;
  f.view.rerender(
    <RemoteWorkspace
      {...f.props}
      workspace={{
        ...f.props.workspace,
        snapshot: {
          ...snapshot,
          conversations: [
            { ...snapshot.conversations[0]!, reading: { activitySequence: 2, readSequence: 0 } },
            { ...snapshot.conversations[1]!, reading: { activitySequence: 5, readSequence: 0 } },
            {
              id: "new-a",
              agentId: "a",
              cwd: "/one",
              title: "New A",
              reading: { activitySequence: 9, readSequence: 0 },
            },
            {
              id: "old-b",
              agentId: "b",
              cwd: "/two",
              title: "Old B",
              reading: { activitySequence: 1, readSequence: 0 },
            },
          ],
        },
      }}
    />,
  );
  const select = screen.getByLabelText("远端会话");
  const groups = within(select).getAllByRole("group");
  expect(groups.map((group) => group.getAttribute("label"))).toEqual(["Agent A", "Agent B"]);
  expect(
    within(groups[0]!)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["New A", "One"]);
  expect(
    within(groups[1]!)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["Two", "Old B"]);
});

it("pins Worker files by worktree and compares two fixed tabs through a real split model", async () => {
  const f = fixture();
  const scope = (conversationId: string) => ({
    conversationId,
    cwd: "/repo/" + conversationId,
    root: "/repo/" + conversationId,
    scopeId: (conversationId === "one" ? "a" : "b").repeat(64),
  });
  f.props.workspace.snapshot.conversations.forEach((conversation) => {
    conversation.cwd = scope(conversation.id).cwd;
  });
  f.bridge.workspaceScope.mockImplementation(async ({ conversationId }) => scope(conversationId));
  f.bridge.workspaceTree.mockImplementation(async ({ conversationId }) => ({
    scope: scope(conversationId),
    path: "",
    parent: null,
    entries: [{ name: "same.txt", path: "same.txt", kind: "file" }],
  }));
  f.bridge.workspaceFile.mockImplementation(async ({ conversationId, path }) => ({
    scope: scope(conversationId),
    path,
    kind: "text",
    text: conversationId === "one" ? "左会话文件" : "",
    bytes: 0,
    hash: "b".repeat(64),
  }));
  f.bridge.workspaceGitStatus.mockImplementation(async ({ conversationId }) => ({
    scope: scope(conversationId),
    available: true,
    repositoryRoot: "/repo",
    comparison: "raw",
    partial: false,
    changes: [{ path: "two/same.txt", staged: "added", working: "modified" }],
    diagnostics: [],
  }));
  for (const [id, title] of [
    ["one", "One"],
    ["two", "Two"],
  ]) {
    f.choose(id);
    await screen.findByRole("heading", { name: title });
    fireEvent.click(screen.getByRole("button", { name: "文件" }));
    const row = await screen.findByRole("button", { name: "same.txt" });
    if (id === "one") {
      fireEvent.click(row);
      expect(await screen.findByText("左会话文件")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "固定文件" }));
    } else {
      fireEvent.doubleClick(row);
      expect(await screen.findByText("（空文件）")).toBeVisible();
    }
  }
  act(() =>
    f.dock.model.doAction(
      Actions.moveNode(
        f.dock.panelId("one", "file", "same.txt"),
        dockGroups(f.dock.model)[0]!.getId(),
        DockLocation.RIGHT,
        -1,
      ),
    ),
  );
  const previews = await screen.findAllByRole("region", { name: "文件内容" });
  expect(previews.map((node) => node.textContent).sort()).toEqual(["左会话文件", "（空文件）"]);
  for (const preview of previews) expect(preview).toBeVisible();
  expect(
    f.bridge.workspaceFile.mock.calls.every(
      ([query]) => query.remote?.hostId === "worker" && query.scopeId === scope(query.conversationId).scopeId,
    ),
  ).toBe(true);
  f.choose("two");
  await screen.findByRole("heading", { name: "Two" });
  fireEvent.click(screen.getByRole("button", { name: "Git" }));
  const repoRoot = await screen.findByText("Git 仓库根 · /repo");
  expect(repoRoot).toBeVisible();
  const gitPanel = within(repoRoot.closest(".workspace-dock-content") as HTMLElement);
  expect(gitPanel.getByText(/工作目录 · \/repo\/two/)).toBeVisible();
  expect(screen.getByRole("heading", { name: "已暂存" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "未暂存" })).toBeVisible();
  expect(f.bridge.workspaceGitStatus).toHaveBeenLastCalledWith(expect.objectContaining({ gitScope: "repository" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "仅会话目录" }));
  await waitFor(() =>
    expect(f.bridge.workspaceGitStatus).toHaveBeenLastCalledWith(expect.objectContaining({ gitScope: "conversation" })),
  );
});

it("uses the selected Worker for path search and for a cross-cwd draft in the same Worker", async () => {
  const f = fixture();
  const scope = (id: string) => ({
    conversationId: id,
    cwd: `/${id}`,
    root: `/${id}`,
    scopeId: (id === "one" ? "1" : "2").repeat(64),
  });
  f.bridge.workspaceScope.mockImplementation(async ({ conversationId }) => scope(conversationId));
  f.bridge.workspaceTree.mockImplementation(async ({ conversationId }) => ({
    scope: scope(conversationId),
    path: "",
    parent: null,
    entries: [{ name: "directory", path: "directory", kind: "directory" }],
  }));
  f.bridge.workspaceSearchPaths.mockImplementation(async ({ conversationId }) => ({
    scope: scope(conversationId),
    entries: [{ path: "hidden-nesting/needle", kind: "file" }],
    partial: false,
  }));
  f.choose("one");
  await screen.findByRole("heading", { name: "One" });
  fireEvent.click(screen.getByRole("button", { name: "文件" }));
  fireEvent.click(await screen.findByRole("button", { name: "引用路径 directory" }));
  fireEvent.change(screen.getByLabelText("同设备目标会话"), { target: { value: "two" } });
  fireEvent.click(screen.getByRole("button", { name: "添加路径引用" }));
  f.choose("two");
  const box = await screen.findByRole("textbox", { name: "消息" });
  await waitFor(() => expect(box).toHaveAttribute("contenteditable", "true"));
  expect(screen.getByRole("button", { name: "移除路径引用 /one/directory" })).toBeVisible();
  replaceComposerText(box, "@needle");
  const path = await screen.findByRole("button", { name: "文件 · /two/hidden-nesting/needle" });
  expect(path.closest("[data-composer-floating]")).not.toBeNull();
  expect(path.closest("form")).toBeNull();
  fireEvent.click(path);
  expect(f.bridge.workspaceSearchPaths).toHaveBeenCalledWith({
    conversationId: "two",
    query: "needle",
    scopeId: scope("two").scopeId,
    remote: f.props.workspace.target,
  });
  expect(composerText(box)).toBe("");
  expect(f.bridge.sendMessage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await waitFor(() =>
    expect(f.bridge.sendRemoteMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        ...f.props.workspace.target,
        execution: expect.objectContaining({
          conversationId: "two",
          input:
            '路径引用（执行设备上的绝对路径，按 JSON 字符串表示）\n- 目录 "/one/directory"\n- 文件 "/two/hidden-nesting/needle"',
        }),
      }),
    ),
  );
});

it("selects an explicit same-device group draft from a Worker file tree and preserves the source scope", async () => {
  const f = fixture();
  const scope = { conversationId: "one", cwd: "/one", root: "/one", scopeId: "1".repeat(64) };
  f.bridge.workspaceScope.mockResolvedValue(scope);
  f.bridge.workspaceTree.mockResolvedValue({
    scope,
    path: "",
    parent: null,
    entries: [{ name: "same.txt", path: "same.txt", kind: "file" }],
  });
  f.bridge.groupPathTargets.mockResolvedValue([
    { groupId: "g1", groupName: "Group One", memberId: "m1", memberName: "Worker member", conversationId: "group-c1" },
    { groupId: "g2", groupName: "Group Two", memberId: "m2", memberName: "Other member", conversationId: "group-c2" },
  ]);
  f.choose("one");
  await screen.findByRole("heading", { name: "One" });
  fireEvent.click(screen.getByRole("button", { name: "文件" }));
  fireEvent.click(await screen.findByRole("button", { name: "引用路径 same.txt" }));
  fireEvent.click(await screen.findByRole("button", { name: "加入群草稿" }));
  const choose = await screen.findByLabelText("同设备群与成员");
  expect(screen.queryByRole("button", { name: "添加路径到群" })).not.toBeInTheDocument();
  fireEvent.change(choose, { target: { value: JSON.stringify(["g2", "m2", "group-c2"]) } });
  fireEvent.click(screen.getByRole("button", { name: "取消加入群" }));
  expect(f.client.groups.draft("test-runtime", "g2").paths).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "加入群草稿" }));
  fireEvent.change(await screen.findByLabelText("同设备群与成员"), {
    target: { value: JSON.stringify(["g2", "m2", "group-c2"]) },
  });
  fireEvent.click(screen.getByRole("button", { name: "添加路径到群" }));
  await screen.findByText("路径已加入「Group Two」草稿。");
  expect(f.bridge.groupPathTargets).toHaveBeenCalledWith({ remote: f.props.workspace.target });
  expect(f.client.groups.draft("test-runtime", "g1").paths).toHaveLength(0);
  expect(f.client.groups.draft("test-runtime", "g2")).toMatchObject({
    mentions: [],
    paths: [
      {
        memberId: "m2",
        conversationId: "group-c2",
        sourceConversationId: "one",
        sourceHostId: "worker",
        sourceInstanceId: "instance",
        scopeId: scope.scopeId,
        path: "same.txt",
        kind: "file",
      },
    ],
  });
});

it("attaches a Worker workspace image and converts it to a path without uploading its preview", async () => {
  const f = fixture();
  const scope = { conversationId: "one", cwd: "/one", root: "/one", scopeId: "1".repeat(64) };
  f.bridge.workspaceScope.mockResolvedValue(scope);
  f.bridge.workspaceTree.mockResolvedValue({
    scope,
    path: "",
    parent: null,
    entries: [{ path: "image.gif", name: "image.gif", kind: "file" }],
  });
  f.bridge.workspaceFile.mockResolvedValue({
    scope,
    path: "image.gif",
    kind: "image",
    mimeType: "image/gif",
    bytes: 26,
    data: "R0lGODlhAQABAAAAACwAAAAAAQABAAA=",
    hash: "a".repeat(64),
  });
  f.choose("one");
  await screen.findByRole("heading", { name: "One" });
  fireEvent.click(screen.getByRole("button", { name: "文件" }));
  fireEvent.click(await screen.findByRole("button", { name: "image.gif" }));
  fireEvent.click(await screen.findByRole("button", { name: "作为图片加入本会话" }));
  expect(screen.getByText("已加入本会话草稿，执行时读取最新版。")).toBeVisible();
  f.choose("one");
  const convert = await screen.findByRole("button", { name: "改发路径" });
  fireEvent.click(convert);
  expect(screen.queryByRole("list", { name: "待发送图片" })).toBeNull();
  expect(screen.getByRole("button", { name: "移除路径引用 /one/image.gif" })).toBeVisible();
  const send = screen.getByRole("button", { name: "发送" });
  await waitFor(() => expect(send).toBeEnabled());
  fireEvent.click(send);
  await waitFor(() =>
    expect(f.bridge.sendRemoteMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        ...f.props.workspace.target,
        execution: expect.objectContaining({
          conversationId: "one",
          input: expect.stringContaining('- 文件 "/one/image.gif"'),
        }),
      }),
    ),
  );
  expect(f.bridge.uploadConversationImage).not.toHaveBeenCalled();
});
