import { composerText, replaceComposerText } from "../test-composer";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Workbench } from "../Workbench";
import { emptySnapshot, makeBridge } from "../test-bridge";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("800px navigation-only mode still opens a conversation and collapses the list", async () => {
  vi.stubGlobal("innerWidth", 800);
  window.history.replaceState(null, "", "#/welcome");
  const f = makeBridge({
    ...emptySnapshot(),
    agents: [{ id: "a", name: "Agent", engine: "codex" }],
    conversations: [{ id: "c", agentId: "a", cwd: "/fixture", title: "Visible conversation" }],
  });
  render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
  await screen.findByRole("button", { name: "Visible conversation" });
  fireEvent.keyDown(screen.getByRole("separator", { name: "功能栏宽度" }), { key: "End" });
  fireEvent.keyDown(screen.getByRole("separator", { name: "会话列表宽度" }), { key: "End" });
  expect(document.querySelector(".workbench")).toHaveAttribute("data-navigation-only", "true");
  expect(screen.queryByRole("separator", { name: "会话列表宽度" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Visible conversation" }));
  await screen.findByRole("textbox", { name: "消息" });
  await waitFor(() => expect(document.querySelector(".workbench")).toHaveAttribute("data-navigation-only", "false"));
  expect(screen.getByRole("button", { name: "展开导航" })).toBeInTheDocument();
  expect(f.bridge.sendMessage).not.toHaveBeenCalled();
  expect(f.bridge.cancelExecution).not.toHaveBeenCalled();
});
it("function tabs hide workspace navigation and restore the last conversation and width", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const f = makeBridge({
    ...emptySnapshot(),
    agents: [{ id: "a", name: "Agent", engine: "codex" }],
    conversations: [{ id: "c", agentId: "a", cwd: "/fixture", title: "Restored conversation" }],
  });
  render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "Restored conversation" }));
  const composer = await screen.findByRole("textbox", { name: "消息" });
  replaceComposerText(composer, "B5 retained draft");
  fireEvent.keyDown(screen.getByRole("separator", { name: "会话列表宽度" }), { key: "End" });
  expect(screen.queryByRole("button", { name: /展开功能栏|收起功能栏/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "知识库" }));
  await waitFor(() => expect(screen.queryByRole("complementary", { name: "工作区导航" })).not.toBeInTheDocument());
  expect(screen.queryByRole("textbox", { name: "消息" })).not.toBeInTheDocument();
  const toggle = screen.getByRole("button", { name: "收起导航" });
  const librarySidebar = await screen.findByRole("complementary", { name: "知识库文档列表" });
  expect(toggle).toBeEnabled();
  fireEvent.click(toggle);
  expect(librarySidebar).not.toBeVisible();
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(
    screen.getByRole("button", { name: "切换到深色" }).compareDocumentPosition(toggle) &
      Node.DOCUMENT_POSITION_PRECEDING,
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "会话" }));
  await waitFor(() => expect(composerText(screen.getByRole("textbox", { name: "消息" }))).toBe("B5 retained draft"));
  expect(document.querySelector<HTMLElement>(".chrome-sidebar")?.style.width).toBe("420px");
  expect(window.location.hash).toContain("conversationId=c");
  expect(f.bridge.sendMessage).not.toHaveBeenCalled();
  expect(f.bridge.cancelExecution).not.toHaveBeenCalled();
});
it.each([false, true])("keeps Groups second in the function rail (expanded: %s)", async (expanded) => {
  window.history.replaceState(null, "", "#/welcome");
  const { bridge } = makeBridge({
    ...emptySnapshot(),
    agents: [{ id: "a", name: "Agent", engine: "codex" }],
    conversations: [{ id: "c", agentId: "a", cwd: "/fixture", title: "Conversation before Groups" }],
  });
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "Conversation before Groups" }));
  await screen.findByRole("textbox", { name: "消息" });
  fireEvent.keyDown(screen.getByRole("separator", { name: "功能栏宽度" }), {
    key: expanded ? "End" : "Home",
  });
  expect(document.querySelector(".workbench")).toHaveAttribute("data-rail-expanded", String(expanded));

  const tools = screen.getByRole("navigation", { name: "工作台功能" });
  const rail = within(tools.closest("#workbench-functions")! as HTMLElement);
  const names = ["群聊", "浏览器", "计划任务", "知识库", "资源库", "Agent 设置", "设备", "默认设置"];
  const buttons = names.map((name) => rail.getByRole("button", { name }));
  expect(within(tools).getAllByRole("button")).toEqual(buttons);
  const chat = rail.getByRole("button", { name: "会话" });
  const [groups] = buttons;
  expect(chat.compareDocumentPosition(groups) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect([chat, ...buttons].every((button) => button.tabIndex === 0)).toBe(true);

  fireEvent.click(groups);
  await screen.findByRole("region", { name: "群聊工作区" });
  expect(groups).toHaveAttribute("aria-current", "page");
  expect(chat).not.toHaveAttribute("aria-current");
  fireEvent.click(chat);
  await screen.findByRole("textbox", { name: "消息" });
  expect(chat).toHaveAttribute("aria-current", "page");
  expect(groups).not.toHaveAttribute("aria-current");
  expect(window.location.hash).toContain("conversationId=c");
});

it("keeps the navigation toggle in the same rail footer outside the scrollable tools", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const { bridge } = makeBridge();
  render(<Workbench bridge={bridge} clientKind="dashboard" />);

  const toggle = await screen.findByRole("button", { name: "收起导航" });
  const rail = toggle.closest("#workbench-functions")!;
  const footer = toggle.parentElement!;
  const tools = screen.getByRole("navigation", { name: "工作台功能" });
  expect(footer).toBe(rail.lastElementChild);
  expect(footer).not.toContainElement(tools);
  expect(toggle).toHaveAttribute("aria-expanded", "true");

  fireEvent.click(toggle);
  expect(screen.getByRole("button", { name: "展开导航" })).toBe(toggle);
  expect(toggle.parentElement).toBe(footer);
  expect(toggle).toHaveAttribute("aria-expanded", "false");

  fireEvent.click(toggle);
  expect(screen.getByRole("button", { name: "收起导航" })).toBe(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
});

it("does not remember an old primary route as the new primary workspace even with identical IDs", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const f = makeBridge({
    ...emptySnapshot(),
    agents: [{ id: "a", name: "Agent", engine: "codex" }],
    conversations: [{ id: "c", agentId: "a", cwd: "/fixture", title: "Same ID conversation" }],
  });
  render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "Same ID conversation" }));
  await screen.findByRole("textbox", { name: "消息" });
  f.bridge.state.mockResolvedValue({ status: "ready", instanceId: "other-primary" });
  act(() => f.states.forEach((listener) => listener({ status: "ready", instanceId: "other-primary" })));
  fireEvent.click(screen.getByRole("button", { name: "知识库" }));
  await screen.findByRole("heading", { name: "知识库" });
  fireEvent.click(screen.getByRole("button", { name: "会话" }));
  await waitFor(() => expect(window.location.hash).toBe("#/welcome"));
  expect(f.bridge.sendMessage).not.toHaveBeenCalled();
});

it("returns to the adjacent conversation after closing the selected knowledge tab", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const f = makeBridge({
    ...emptySnapshot(),
    agents: [{ id: "a", name: "Agent", engine: "codex" }],
    conversations: [{ id: "c", agentId: "a", cwd: "/fixture", title: "Adjacent conversation" }],
  });
  render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "Adjacent conversation" }));
  const composer = await screen.findByRole("textbox", { name: "消息" });
  replaceComposerText(composer, "保留草稿");
  fireEvent.click(screen.getByRole("button", { name: "知识库" }));
  const tab = await screen.findByRole("tab", { name: /知识库/ });
  const close = tab.querySelector<HTMLElement>(".flexlayout__tab_button_trailing");
  expect(close).not.toBeNull();
  fireEvent.click(close!);
  await waitFor(() => expect(composerText(screen.getByRole("textbox", { name: "消息" }))).toBe("保留草稿"));
  expect(window.location.hash).toContain("conversationId=c");
});

it("opens project and conversation row actions as distinct tabs and restores the original draft", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const f = makeBridge({
    ...emptySnapshot(),
    agents: [{ id: "a", name: "Agent", engine: "codex" }],
    conversations: [{ id: "c", agentId: "a", cwd: "/fixture", title: "Conversation tab" }],
    projects: [{ id: "p", cwd: "/fixture", name: "Project tab", archived: false, revision: 1 }],
  });
  render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
  const chat = await screen.findByRole("button", { name: "Conversation tab" });
  fireEvent(chat, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
  replaceComposerText(await screen.findByRole("textbox", { name: "消息" }), "会话草稿");
  fireEvent.mouseDown(screen.getByRole("tab", { name: "项目" }), { button: 0, ctrlKey: false });
  fireEvent.contextMenu(screen.getByRole("button", { name: "Project tab" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "在新标签中打开" }));
  await screen.findByRole("heading", { name: "Project tab" });
  expect(screen.getAllByRole("tab", { name: "Project tab" })).toHaveLength(1);
  fireEvent.click(screen.getByRole("tab", { name: "Conversation tab" }));
  await waitFor(() => expect(composerText(screen.getByRole("textbox", { name: "消息" }))).toBe("会话草稿"));
  expect(f.bridge.sendMessage).not.toHaveBeenCalled();
});

it("returns from a newly configured first Agent to workspace navigation instead of reopening setup", async () => {
  const snapshot = emptySnapshot();
  const f = makeBridge(snapshot);
  f.bridge.setupAgent.mockImplementation(async (intent) => {
    const agent = { id: intent.agentId, engine: intent.engine, name: intent.name };
    snapshot.agents.push(agent);
    return { state: "accepted", intent, agent, configurationId: intent.configurationId };
  });
  render(<Workbench bridge={f.bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "创建第一个 Agent" }));
  fireEvent.change(await screen.findByLabelText("名称"), { target: { value: "首次助理" } });
  const create = screen.getByRole("button", { name: "创建 Agent" });
  await waitFor(() => expect(create).toBeEnabled());
  fireEvent.click(create);
  await waitFor(() => expect(window.location.hash).toContain("agent-configuration"));
  fireEvent.click(screen.getByRole("button", { name: "会话" }));
  await screen.findByRole("button", { name: "新建项目" });
  expect(window.location.hash).toBe("#/welcome");
  expect(f.bridge.setupAgent).toHaveBeenCalledOnce();
});

it("keeps the automatic workspace split, hiding it outside the owning conversation", async () => {
  const f = makeBridge({
    ...emptySnapshot(),
    agents: [{ id: "a", name: "Agent", engine: "codex" }],
    conversations: [{ id: "c", agentId: "a", cwd: "/fixture", title: "Working conversation" }],
  });
  render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "Working conversation" }));
  fireEvent.click(await screen.findByRole("button", { name: "历史" }));
  const history = await screen.findByRole("tab", { name: /历史.*Working conversation/ });
  const label = history.querySelector(".dock-tab-label")!;
  expect(label).not.toHaveAttribute("data-cwb-hidden-auto");
  fireEvent.click(screen.getByRole("button", { name: "知识库" }));
  await screen.findByRole("button", { name: "新建文档" });
  await waitFor(() => {
    const visible = screen.queryAllByRole("tab", { name: /历史.*Working conversation/ });
    expect(visible.filter((tab) => !tab.querySelector("[data-cwb-hidden-auto]"))).toHaveLength(0);
  });
  fireEvent.click(screen.getByRole("button", { name: "会话" }));
  const restored = await screen.findByRole("tab", { name: /历史.*Working conversation/, selected: true });
  expect(restored.querySelector(".dock-tab-label")).not.toHaveAttribute("data-cwb-hidden-auto");
});

it("opens the separate Agent settings directory without a configuration button in conversation navigation", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const f = makeBridge({ ...emptySnapshot(), agents: [{ id: "guide", name: "导航助理", engine: "codex" }] });
  render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
  fireEvent.mouseDown(await screen.findByRole("tab", { name: "Agent" }), { button: 0, ctrlKey: false });
  expect(screen.queryByRole("button", { name: "Agent 配置" })).not.toBeInTheDocument();
  expect(await screen.findByRole("button", { name: /导航助理/ })).toBeVisible();
  expect(screen.queryByRole("button", { name: "退出工作台" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Agent 设置" }));
  expect(await screen.findByRole("heading", { name: "Agent 设置" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "新会话" })).not.toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "引擎配置" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /导航助理/ }));
  expect(await screen.findByRole("heading", { name: "导航助理 的配置" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Agent 设置" })).toHaveAttribute("aria-current", "page");
});

it("keeps theme and confirmed desktop quit in the rail footer", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const { bridge } = makeBridge();
  render(<Workbench bridge={bridge} clientKind="electron" />);
  const theme = await screen.findByRole("button", { name: /切换到[深浅]色/ });
  const current = theme.getAttribute("aria-label");
  fireEvent.click(theme);
  expect(theme.getAttribute("aria-label")).not.toBe(current);
  const quit = screen.getByRole("button", { name: "退出工作台" });
  expect(quit.parentElement).toBe(theme.parentElement);
  expect(quit.parentElement).toBe(screen.getByRole("button", { name: "收起导航" }).parentElement);
  fireEvent.click(quit);
  await waitFor(() => expect(bridge.requestQuit).toHaveBeenCalledOnce());
});

it("keeps one management tab and restores the active Agent category and selected Agent", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const snapshot = {
    ...emptySnapshot(),
    agents: [
      { id: "one", name: "首选助理", engine: "codex" },
      { id: "two", name: "第二助理", engine: "codex" },
    ],
    conversations: [{ id: "chat", title: "可返回的对话", agentId: "one", cwd: "/demo" }],
  };
  const { bridge } = makeBridge(snapshot);
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "可返回的对话" }));
  await screen.findByRole("tab", { name: "可返回的对话" });
  fireEvent.click(screen.getByRole("button", { name: "Agent 设置" }));
  fireEvent.click(await screen.findByRole("button", { name: /第二助理/ }));
  await screen.findByRole("heading", { name: "第二助理 的配置" });
  const engines = screen.getByRole("tab", { name: "引擎配置" });
  act(() => engines.focus());
  fireEvent.keyDown(engines, { key: "Enter" });
  const activeEngines = await screen.findByRole("tab", { name: "引擎配置", selected: true });
  expect(activeEngines).toHaveFocus();
  fireEvent.click(screen.getByRole("tab", { name: "可返回的对话" }));
  await screen.findByRole("heading", { name: "可返回的对话" });
  fireEvent.click(screen.getByRole("tab", { name: "Agent 设置" }));
  expect(await screen.findByRole("tab", { name: "引擎配置" })).toHaveAttribute("aria-selected", "true");
  const agents = screen.getByRole("tab", { name: "Agent 配置" });
  act(() => agents.focus());
  fireEvent.keyDown(agents, { key: " " });
  expect(await screen.findByRole("heading", { name: "第二助理 的配置" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Agent 配置", selected: true })).toHaveFocus();
  expect(screen.getAllByRole("tab", { name: "Agent 设置" })).toHaveLength(1);
});

it("opens Settings across real group dock tabs and focuses the exact global approval in Collaboration", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const snapshot = {
    ...emptySnapshot(),
    agents: [{ id: "a", name: "助手", engine: "codex" }],
    conversations: [
      {
        id: "group-conversation",
        agentId: "a",
        cwd: "/fixture",
        purpose: { kind: "group-member" as const, groupId: "target", memberId: "member" },
      },
    ],
    pending: [
      {
        executionId: "run",
        conversationId: "group-conversation",
        requestId: "approval",
        method: "item/commandExecution/requestApproval",
        state: "pending" as const,
        attempt: 1,
        nativeTurnId: "turn",
        params: { command: "echo approval" },
      },
    ],
  };
  const groups = [
    { id: "first", name: "起始群", revision: 1, paused: false, mode: "mentions" as const },
    { id: "target", name: "目标群", revision: 1, paused: false, mode: "mentions" as const },
  ];
  const { bridge } = makeBridge(snapshot);
  bridge.groups.mockResolvedValue(groups);
  bridge.groupSnapshot.mockImplementation(async (id) => ({
    group: groups.find((group) => group.id === id)!,
    members:
      id === "target"
        ? [{ id: "member", groupId: id, agentId: "a", conversationId: "group-conversation", completedThrough: 0 }]
        : [],
    messages: [],
    deliveries: [],
    capabilities: { localMentions: true, crossDevice: true, automaticRouting: true, memberTools: true },
  }));
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "群聊" }));
  await screen.findByRole("complementary", { name: "群列表" });
  const groupsList = () => within(screen.getByRole("complementary", { name: "群列表" }));
  fireEvent.click(await groupsList().findByRole("button", { name: "起始群" }));
  await screen.findByRole("heading", { name: "起始群" });
  fireEvent.contextMenu(groupsList().getByRole("button", { name: "目标群" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "群设置" }));
  expect(await screen.findByRole("heading", { name: "目标群" })).toBeVisible();
  expect(await screen.findByRole("tab", { name: "设置" })).toHaveAttribute("aria-selected", "true");
  fireEvent.click(screen.getByRole("button", { name: "返回群消息" }));

  fireEvent.click(groupsList().getByRole("button", { name: "起始群" }));
  await screen.findByRole("heading", { name: "起始群" });
  fireEvent.click(await screen.findByRole("button", { name: "待处理 1 项" }));
  const pending = await screen.findByRole("dialog", { name: "待处理" });
  fireEvent.click(within(pending).getByRole("button", { name: /原生审批/ }));
  const collaboration = await screen.findByRole("tabpanel", { name: "协作" });
  const approve = await within(collaboration).findByRole("button", { name: "允许本次" });
  const card = approve.closest("[data-pending-target]");
  await waitFor(() => expect(card).toHaveFocus());
  expect(card?.closest("details")).toHaveAttribute("open");
  expect(bridge.respond).not.toHaveBeenCalled();
});

it("renames the real group dock tab and header with the confirmed profile update", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const { bridge } = makeBridge();
  let group = { id: "rename-target", name: "原群名", revision: 1, paused: false, mode: "mentions" as const };
  bridge.groups.mockImplementation(async () => [group]);
  bridge.groupSnapshot.mockImplementation(async () => ({
    group,
    members: [],
    messages: [],
    deliveries: [],
    capabilities: { localMentions: true, crossDevice: true, automaticRouting: true, memberTools: true },
  }));
  bridge.updateGroupProfile.mockImplementation(async ({ profile }) => {
    group = { ...group, name: profile.name, revision: profile.expectedRevision + 1 };
    return { name: group.name, avatar: profile.avatar, revision: group.revision, lastRequestId: profile.requestId };
  });
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "群聊" }));
  fireEvent.click(await screen.findByRole("button", { name: "原群名" }));
  expect(await screen.findByRole("tab", { name: "原群名" })).toBeVisible();
  fireEvent.click(await screen.findByRole("button", { name: "群成员与设置" }));
  fireEvent.mouseDown(screen.getByRole("tab", { name: "设置" }), { button: 0 });
  const profile = within(screen.getByRole("form", { name: "群资料" }));
  fireEvent.change(profile.getByRole("textbox", { name: "群名称" }), { target: { value: "确认后的群名" } });
  fireEvent.click(profile.getByRole("button", { name: "保存群资料" }));
  expect(await screen.findByRole("tab", { name: "确认后的群名" })).toBeVisible();
  expect(await screen.findByRole("heading", { name: "确认后的群名" })).toBeVisible();
  expect(screen.queryByRole("tab", { name: "原群名" })).not.toBeInTheDocument();
  expect(bridge.updateGroupProfile).toHaveBeenCalledOnce();
});

it("opens a fresh private first-message draft for the exact local group member", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const snapshot = {
    ...emptySnapshot(),
    agents: [
      { id: "member-agent", name: "同名助手", engine: "codex" as const },
      { id: "other", name: "同名助手", engine: "codex" as const },
    ],
    conversations: [
      {
        id: "member-history",
        agentId: "member-agent",
        cwd: "/member/current-cwd",
        purpose: { kind: "group-member" as const, groupId: "group", memberId: "member" },
      },
    ],
  };
  const { bridge } = makeBridge(snapshot);
  const group = { id: "group", name: "私聊验收群", revision: 1, paused: false, mode: "mentions" as const };
  bridge.groups.mockResolvedValue([group]);
  bridge.groupSnapshot.mockResolvedValue({
    group,
    members: [
      {
        id: "member",
        groupId: group.id,
        conversationId: "member-history",
        agentId: "member-agent",
        completedThrough: 0,
      },
    ],
    messages: [
      {
        id: "prior",
        groupId: group.id,
        sequence: 1,
        author: "member",
        memberId: "member",
        authorName: "同名助手",
        text: "不带入私聊的群内合成内容",
        mentions: [],
        createdAt: "2026-12-28T00:00:00Z",
      },
    ],
    deliveries: [],
    capabilities: { localMentions: true, crossDevice: true, memberTools: true, automaticRouting: true },
  });
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "群聊" }));
  fireEvent.click(await screen.findByRole("button", { name: "私聊验收群" }));
  fireEvent.click(await screen.findByRole("button", { name: "查看同名助手名片" }));
  fireEvent.click(
    within(await screen.findByRole("dialog", { name: "同名助手" })).getByRole("button", { name: "与该 Agent 私聊" }),
  );
  const draft = await screen.findByLabelText("第一条消息");
  expect(composerText(draft)).toBe("");
  expect(window.location.hash).toMatch(/#\/directory-conversation\?draftId=/);
  expect(bridge.startConversation).not.toHaveBeenCalled();
  expect(bridge.selectPrimarySource).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue("/member/current-cwd")).toBeVisible();
  expect(
    screen.queryAllByText("不带入私聊的群内合成内容").filter((element) => element.closest("[hidden]") === null),
  ).toHaveLength(0);
});
