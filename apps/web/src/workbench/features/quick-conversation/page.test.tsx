import { composerText, replaceComposerText } from "../../test-composer";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ConversationStartInput, ConversationStartReceipt } from "@cwb/runtime-core";
import { Workbench } from "../../Workbench";
import { emptySnapshot, makeBridge, deferred } from "../../test-bridge";
import { QuickConversationClient } from "./client";
import { QuickConversation } from "./page";
import { ConversationTitlesClient, RenameConversation } from "./titles";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
async function discardMenuItem() {
  fireEvent.keyDown(screen.getByRole("button", { name: "新会话更多操作" }), { key: "Enter" });
  return screen.findByRole("menuitem", { name: "丢弃草稿" });
}

function setup() {
  const snapshot = emptySnapshot();
  snapshot.agents = [{ id: "a", engine: "codex", name: "默认助理" }];
  const f = makeBridge(snapshot);
  f.bridge.agentEngineConfiguration.mockImplementation(async (agentId) => ({ agentId, configurationId: "profile" }));
  return { ...f, snapshot };
}
function receipt(intent: ConversationStartInput): Extract<ConversationStartReceipt, { state: "accepted" }> {
  const conversation = {
    id: intent.conversationId,
    agentId: intent.agentId!,
    cwd: "/workspace",
    title: "自动临时名",
    titleRevision: 0,
    titleSource: "provisional" as const,
  };
  return {
    state: "accepted",
    intent,
    resolved: conversation,
    conversation,
    execution: {
      id: intent.executionId,
      conversationId: intent.conversationId,
      agentId: conversation.agentId,
      input: intent.input,
      status: "queued",
      attempts: 0,
    },
  };
}
it("actual home entry opens message-first with defaults; IME does not send and later typing transfers after a delayed acceptance", async () => {
  const { bridge } = setup(),
    pending = deferred<ConversationStartReceipt>();
  bridge.workbenchPreferences.mockResolvedValue({
    preferences: { revision: 0, defaultAgentId: "a", defaultCwd: "/workspace", onboardingHandled: false },
    nativeDefaults: { codexConfig: "/config", codexAuth: "/auth", claudeConfig: "/claude" },
  });
  bridge.startConversation.mockReturnValueOnce(pending.promise);
  render(<Workbench bridge={bridge} />);
  const text = await screen.findByLabelText("第一条消息");
  expect(screen.getByRole("radiogroup", { name: "Agent" })).toBeVisible();
  expect(
    within(screen.getByRole("region", { name: "聊天记录" })).getByRole("radiogroup", { name: "Agent" }),
  ).toBeVisible();
  expect(
    within(screen.getByRole("radiogroup", { name: "Agent" })).getByRole("radio", {
      name: "默认助理 · Codex",
      checked: true,
    }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeDisabled();
  replaceComposerText(text, "  \n ");
  expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeDisabled();
  fireEvent.keyDown(text, { key: "Enter" });
  expect(bridge.startConversation).not.toHaveBeenCalled();
  replaceComposerText(text, "首条中文");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeEnabled());
  fireEvent.keyDown(text, { key: "Enter", isComposing: true, keyCode: 229 });
  expect(bridge.startConversation).not.toHaveBeenCalled();
  fireEvent.keyDown(text, { key: "Enter", shiftKey: true });
  expect(bridge.startConversation).not.toHaveBeenCalled();
  fireEvent.keyDown(text, { key: "Enter", keyCode: 13 });
  await waitFor(() => expect(bridge.startConversation).toHaveBeenCalledTimes(1));
  const original = bridge.startConversation.mock.calls[0][0];
  expect(original).toMatchObject({ agentId: "a", preferencesRevision: 0, input: "首条中文\n" });
  expect(original.cwd).toBeUndefined();
  expect(bridge.chooseDirectory).not.toHaveBeenCalled();
  replaceComposerText(text, "后续草稿");
  const busyDiscard = await discardMenuItem();
  expect(busyDiscard).toHaveAttribute("aria-disabled", "true");
  fireEvent.keyDown(busyDiscard, { key: "Escape" });
  const result = receipt(original);
  expect(screen.queryByText("自动临时名")).not.toBeInTheDocument();
  pending.resolve(result);
  expect(composerText(await screen.findByLabelText("消息"))).toBe("后续草稿");
  expect(screen.getAllByText("自动临时名").length).toBeGreaterThan(0);
  expect(bridge.createConversation).not.toHaveBeenCalled();
});
it("failed binding reads are explicit and retryable; unknown first message remains locked across navigation and has a safe abandon outlet", async () => {
  const { bridge, snapshot } = setup();
  bridge.agentEngineConfiguration.mockRejectedValueOnce(Error("binding read failed"));
  const client = new QuickConversationClient(bridge);
  client.connect({ status: "ready", instanceId: "runtime" });
  client.begin("draft", "a", { revision: 0, defaultAgentId: "a", defaultCwd: "/workspace", onboardingHandled: true });
  const props = {
    client,
    draftKey: "draft",
    snapshot,
    ready: true,
    onCreated: vi.fn(),
    onCancel: vi.fn(),
    onConfigure: vi.fn(),
    onReloadDefaults: async () => undefined,
  };
  const view = render(<QuickConversation {...props} />);
  expect(await screen.findByText("binding read failed")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "重新核对 Agent 配置" }));
  replaceComposerText(screen.getByLabelText("第一条消息"), "原消息");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeEnabled());
  bridge.startConversation.mockRejectedValueOnce(Error("lost ACK"));
  fireEvent.click(screen.getByRole("button", { name: "发送并开始会话" }));
  await screen.findByRole("button", { name: "只读核对原首消息" });
  view.unmount();
  render(<QuickConversation {...props} />);
  expect(composerText(screen.getByLabelText("第一条消息"))).toBe("原消息");
  expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "选择工作目录" })).toBeDisabled();
  const discard = await discardMenuItem();
  expect(discard).toHaveAttribute("aria-disabled", "true");
  fireEvent.keyDown(discard, { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: "只读核对原首消息" }));
  await screen.findByText(/尚未查到原首消息回执/);
  expect(bridge.startConversation).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "放弃此首消息并开始新草稿（不撤销原提交）" }));
  expect(composerText(screen.getByLabelText("第一条消息"))).toBe("");
  expect(screen.getByRole("button", { name: "只读核对已放弃的首消息" })).toBeInTheDocument();
  expect(bridge.startConversation).toHaveBeenCalledTimes(1);
});
it("manual rename preserves later typing, requires read-only resolution after unknown, and never retries the mutation", async () => {
  const { bridge, snapshot } = setup(),
    conversation = {
      id: "c",
      agentId: "a",
      cwd: "/workspace",
      title: "临时名",
      titleRevision: 0,
      titleSource: "provisional" as const,
    };
  snapshot.conversations = [conversation];
  const client = new ConversationTitlesClient(bridge);
  render(<RenameConversation client={client} conversation={conversation} ready />);
  fireEvent.click(screen.getByRole("button", { name: "修改名称" }));
  fireEvent.change(screen.getByLabelText("会话名称"), { target: { value: "我的名称" } });
  bridge.renameConversation.mockRejectedValueOnce(Error("ACK lost"));
  fireEvent.click(screen.getByRole("button", { name: "保存名称" }));
  await screen.findByText(/原改名待核对/);
  expect(screen.getByRole("button", { name: "保存名称" })).toBeDisabled();
  snapshot.conversations = [{ ...conversation, title: "我的名称", titleRevision: 1, titleSource: "manual" }];
  fireEvent.click(screen.getByRole("button", { name: "只读核对名称" }));
  await screen.findByText(/最近读取：我的名称/);
  expect(bridge.renameConversation).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "结束核对（不撤销原提交）" }));
  expect(screen.getByRole("button", { name: "保存名称" })).toBeEnabled();
  expect(bridge.renameConversation).toHaveBeenCalledTimes(1);
});
it("keeps auxiliary naming out of the header, hides the closed native turn steering and still permits normal queued messages", async () => {
  const { ConversationView } = await import("../conversation");
  const { bridge } = setup();
  render(
    <ConversationView
      bridge={bridge}
      agent={{ id: "a", engine: "codex", name: "助手" }}
      conversation={{
        id: "c",
        agentId: "a",
        cwd: "/workspace",
        title: "临时名称",
        titleGeneration: {
          executionId: "e",
          state: "running",
          startedAt: new Date().toISOString(),
          stopConfirmed: false,
        },
      }}
      executions={[
        {
          id: "e",
          agentId: "a",
          conversationId: "c",
          input: "first",
          output: "reply",
          status: "running",
          attempts: 1,
          nativeTurnId: "closed-main",
        },
      ]}
      canSend
      canStartInOtherDirectory={false}
      agentBlocked={false}
    />,
  );
  expect(screen.queryByText("正在整理名称（独立辅助调用）")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "追加到当前回合" })).not.toBeInTheDocument();
  replaceComposerText(screen.getByLabelText("消息"), "next queued");
  fireEvent.keyDown(screen.getByLabelText("消息"), { key: "Enter", keyCode: 13 });
  await waitFor(() =>
    expect(bridge.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: "c", input: "next queued" }),
    ),
  );
  expect(bridge.steerMessage).not.toHaveBeenCalled();
});
it("retries a live title cleanup on Claude through cancel, while a restarted service keeps unknown without offering false reconciliation", async () => {
  const { ActivityPanel } = await import("../requests");
  const { bridge } = setup();
  const execution = {
    id: "e",
    agentId: "a",
    conversationId: "c",
    input: "main reply completed",
    status: "unknown" as const,
    attempts: 1,
  };
  const conversation = {
    id: "c",
    agentId: "a",
    cwd: "/workspace",
    titleGeneration: {
      executionId: "e",
      state: "unknown" as const,
      startedAt: new Date().toISOString(),
      stopConfirmed: false,
      canRetryStop: true,
    },
  };
  bridge.cancelExecution.mockResolvedValueOnce({ ...execution, status: "completed" });
  const page = render(
    <ActivityPanel
      bridge={bridge}
      executions={[execution]}
      conversations={[conversation]}
      requests={[]}
      canReconcile={false}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "重试停止名称辅助调用" }));
  await screen.findByText("名称辅助调用已确认停止，主回复保留。");
  expect(bridge.cancelExecution).toHaveBeenCalledWith("e");
  expect(bridge.reconcileExecution).not.toHaveBeenCalled();
  page.rerender(
    <ActivityPanel
      bridge={bridge}
      executions={[execution]}
      conversations={[{ ...conversation, titleGeneration: { ...conversation.titleGeneration, canRetryStop: false } }]}
      requests={[]}
      canReconcile
    />,
  );
  expect(screen.queryByRole("button", { name: "重试停止名称辅助调用" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "核对状态" })).not.toBeInTheDocument();
  expect(screen.getByText(/当前服务无法确认原名称辅助调用已经停止/)).toBeInTheDocument();
  expect(screen.queryByText("名称辅助调用已确认停止，主回复保留。")).not.toBeInTheDocument();
  expect(bridge.cancelExecution).toHaveBeenCalledTimes(1);
});
it("production first-message menu applies only its full candidate and includes it in the original first-send proof", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const { bridge } = setup();
  bridge.startConversation.mockImplementation(async (input) => receipt(input));
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "新建会话" }));
  const text = await screen.findByLabelText("第一条消息");
  replaceComposerText(text, "first message");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "模型与推理设置" }));
  fireEvent.change(await screen.findByLabelText("模型"), { target: { value: "custom/model" } });
  const slider = screen.getByRole("slider", { name: "推理等级" });
  fireEvent.keyDown(slider, { key: "End" });
  fireEvent.keyDown(slider, { key: "ArrowLeft" });
  expect(slider).toHaveAttribute("aria-valuetext", "high");
  fireEvent.click(screen.getByRole("button", { name: "应用于会话" }));
  expect(bridge.startConversation).not.toHaveBeenCalled();
  expect(bridge.saveConversationExecutionPreferences).not.toHaveBeenCalled();
  expect(composerText(text)).toBe("first message");
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: "发送并开始会话" }));
  await waitFor(() => expect(bridge.startConversation).toHaveBeenCalledOnce());
  expect(bridge.startConversation.mock.calls[0]![0]).toMatchObject({
    input: "first message",
    initialExecutionPreferences: { model: "custom/model", reasoningEffort: "high" },
  });
});

it("keeps the current directory above the message and preserves typing while its original picker is pending", async () => {
  const { bridge, snapshot } = setup(),
    picked = deferred<string | undefined>();
  bridge.chooseDirectory.mockReturnValue(picked.promise);
  const client = new QuickConversationClient(bridge);
  client.connect({ status: "ready", instanceId: "runtime" });
  client.begin("directory", "a", {
    revision: 0,
    defaultAgentId: "a",
    defaultCwd: "/workspace",
    onboardingHandled: true,
  });
  render(
    <QuickConversation
      client={client}
      draftKey="directory"
      snapshot={snapshot}
      ready
      executionDeviceLabel="主 Server"
      onCreated={vi.fn()}
      onCancel={vi.fn()}
      onConfigure={vi.fn()}
      onReloadDefaults={async () => undefined}
    />,
  );
  const message = screen.getByLabelText("第一条消息"),
    directory = screen.getByRole("button", { name: "选择工作目录" });
  const path = screen.getByRole("textbox", { name: /工作目录 · 主 Server/ });
  expect(path).toHaveValue("/workspace");
  expect(directory).toHaveAccessibleDescription("工作目录 · 主 Server");
  expect(directory.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  replaceComposerText(message, "before picker");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeEnabled());
  fireEvent.click(directory);
  expect(bridge.chooseDirectory).toHaveBeenCalledOnce();
  expect(directory).toBeDisabled();
  const discard = await discardMenuItem();
  expect(discard).toHaveAttribute("aria-disabled", "true");
  fireEvent.keyDown(discard, { key: "Escape" });
  replaceComposerText(message, "typed during picker");
  fireEvent.keyDown(message, { key: "Enter", keyCode: 13 });
  expect(bridge.startConversation).not.toHaveBeenCalled();
  picked.resolve("/workspace/chosen");
  await waitFor(() => expect(path).toHaveValue("/workspace/chosen"));
  expect(composerText(message)).toBe("typed during picker");
  expect(directory).toBeEnabled();
});
it("does not reuse retained defaults when the production refresh fails", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const { bridge } = setup();
  bridge.chooseDirectory.mockResolvedValue("/manual/selected");
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "新建会话" }));
  const directory = await screen.findByRole("button", { name: "选择工作目录" });
  await waitFor(() => expect(directory).toBeEnabled());
  fireEvent.click(directory);
  await waitFor(() => expect(screen.getByRole("textbox", { name: /工作目录/ })).toHaveValue("/manual/selected"));
  bridge.workbenchPreferences.mockRejectedValueOnce(Error("default read unavailable"));
  fireEvent.click(screen.getByRole("button", { name: "重新采用默认目录" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("default read unavailable");
  expect(screen.getByRole("textbox", { name: /工作目录/ })).toHaveValue("/manual/selected");
  expect(bridge.startConversation).not.toHaveBeenCalled();
});

it("preserves a home draft across rail navigation and confirms explicit discard before starting fresh", async () => {
  const { bridge } = setup();
  bridge.workbenchPreferences.mockResolvedValue({
    preferences: { revision: 0, defaultAgentId: "a", defaultCwd: "/device", onboardingHandled: true },
    nativeDefaults: { codexConfig: "/config", codexAuth: "/auth", claudeConfig: "/claude" },
  });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<Workbench bridge={bridge} />);
  replaceComposerText(await screen.findByLabelText("第一条消息"), "keep my draft");
  fireEvent.click(screen.getByRole("button", { name: "默认设置" }));
  await screen.findByRole("heading", { name: "工作台默认设置" });
  expect(confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "会话" }));
  expect(composerText(await screen.findByLabelText("第一条消息"))).toBe("keep my draft");
  expect(screen.queryByRole("button", { name: "关闭草稿" })).toBeNull();
  const trigger = screen.getByRole("button", { name: "新会话更多操作" });
  expect(trigger.closest("header")).toBeTruthy();
  expect(trigger.closest("form")).toBeNull();
  fireEvent.click(await discardMenuItem());
  expect(confirm).toHaveBeenCalledExactlyOnceWith("确定丢弃这份新会话草稿吗？丢弃后无法恢复。");
  expect(composerText(screen.getByLabelText("第一条消息"))).toBe("keep my draft");
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(screen.queryByRole("menuitem", { name: "丢弃草稿" })).toBeNull();
  confirm.mockReturnValue(true);
  fireEvent.click(await discardMenuItem());
  expect(confirm).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(composerText(screen.getByLabelText("第一条消息"))).toBe(""));
  await waitFor(() => expect(trigger).toHaveAttribute("aria-expanded", "false"));
  fireEvent.click(await discardMenuItem());
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(composerText(await screen.findByLabelText("第一条消息"))).toBe("");
  expect(bridge.startConversation).not.toHaveBeenCalled();
});

it("starts a real project draft at the project directory and sends the changed Agent and directory together", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const { bridge, snapshot } = setup();
  const project = { id: "review", name: "Review project", cwd: "/project/root", archived: false, revision: 1 };
  snapshot.projects = [project];
  snapshot.agents.push({ id: "b", name: "审查助理", engine: "codex" });
  bridge.projects.mockResolvedValue([project]);
  bridge.chooseDirectory.mockResolvedValue("/device/override");
  const pending = deferred<ConversationStartReceipt>();
  bridge.startConversation.mockReturnValueOnce(pending.promise);
  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "Review project" }));
  fireEvent.click(await screen.findByRole("button", { name: "项目中新建会话" }));
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  replaceComposerText(await screen.findByLabelText("第一条消息"), "Discarded project draft");
  fireEvent.click(await discardMenuItem());
  expect(confirm).toHaveBeenCalledOnce();
  expect(bridge.startConversation).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole("button", { name: "项目中新建会话" }));
  expect(composerText(await screen.findByLabelText("第一条消息"))).toBe("");
  const directory = await screen.findByRole("button", { name: "选择工作目录" });
  const path = screen.getByRole("textbox", { name: /工作目录/ });
  expect(path).toHaveValue("/project/root");
  replaceComposerText(screen.getByLabelText("第一条消息"), "Project first message");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeEnabled());
  fireEvent.change(path, { target: { value: "" } });
  expect(path).toHaveValue("");
  expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeDisabled();
  fireEvent.submit(screen.getByRole("form", { name: "开始新会话" }));
  expect(bridge.startConversation).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "重新采用默认目录" }));
  expect(path).toHaveValue("/project/root");
  fireEvent.click(
    await within(screen.getByRole("radiogroup", { name: "Agent" })).findByRole("radio", { name: /审查助理/ }),
  );
  fireEvent.click(directory);
  await waitFor(() => expect(path).toHaveValue("/device/override"));
  fireEvent.change(path, { target: { value: "/device/manual project" } });
  bridge.selectPrimarySource.mockImplementation(async ({ purpose, path }) => ({
    instanceId: "test-runtime",
    purpose,
    path,
  }));
  replaceComposerText(screen.getByLabelText("第一条消息"), "Project first message");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "发送并开始会话" }));
  await waitFor(() => expect(bridge.startConversation).toHaveBeenCalledOnce());
  const input = bridge.startConversation.mock.calls[0][0];
  expect(input).toMatchObject({
    agentId: "b",
    cwd: "/device/manual project",
    projectId: project.id,
    input: "Project first message",
  });
  expect(input).not.toHaveProperty("preferencesRevision");
  expect(snapshot.conversations).toHaveLength(0);
  const value = receipt(input);
  const conversation = { ...value.conversation, cwd: "/device/manual project", projectId: project.id };
  pending.resolve({ ...value, conversation, resolved: conversation });
  expect(await screen.findByLabelText("消息")).toBeVisible();
  expect(bridge.createConversation).not.toHaveBeenCalled();
});

it("keeps an archived default Agent's homepage draft editable and permits selecting an active Agent", async () => {
  const { bridge, snapshot, emit } = setup();
  const retired = { ...snapshot.agents[0]!, archived: true };
  const active = { id: "b", name: "备用助理", engine: "codex" };
  snapshot.agents = [...snapshot.agents, active, { ...retired, id: "c", name: "其他归档助理" }];
  const defaults = {
    preferences: { revision: 0, defaultAgentId: "a", defaultCwd: "/workspace", onboardingHandled: true },
    nativeDefaults: { codexConfig: "/config", codexAuth: "/auth", claudeConfig: "/claude" },
  };
  bridge.workbenchPreferences.mockResolvedValue(defaults);
  render(<Workbench bridge={bridge} />);
  const text = await screen.findByLabelText("第一条消息");
  replaceComposerText(text, "待保留草稿");
  expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeEnabled();
  bridge.workbenchPreferences.mockResolvedValue({
    ...defaults,
    preferences: { ...defaults.preferences, revision: 1, defaultAgentId: null },
  });
  act(() => emit({ sequence: 1, event: { type: "agent.updated", agent: retired } }));
  expect(await screen.findByText(/已归档。草稿仍可编辑/)).toBeVisible();
  expect(composerText(screen.getByLabelText("第一条消息"))).toBe("待保留草稿");
  replaceComposerText(screen.getByLabelText("第一条消息"), "归档后继续编辑");
  expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeDisabled();
  fireEvent.submit(screen.getByRole("form", { name: "开始新会话" }));
  expect(bridge.startConversation).not.toHaveBeenCalled();
  const activeOption = await within(screen.getByRole("radiogroup", { name: "Agent" })).findByRole("radio", {
    name: /备用助理/,
  });
  expect(
    within(screen.getByRole("radiogroup", { name: "Agent" })).queryByRole("radio", { name: /其他归档助理/ }),
  ).not.toBeInTheDocument();
  fireEvent.click(activeOption);
  await waitFor(() => expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "发送并开始会话" }));
  await waitFor(() =>
    expect(bridge.startConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: "b",
        preferencesRevision: 1,
        input: "归档后继续编辑",
      }),
    ),
  );
});

it("preserves a project draft when it is archived and still sends it with the original project", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const { bridge, snapshot, emit } = setup();
  const project = {
    id: "retiring",
    name: "Project to archive",
    cwd: "/project/original",
    archived: false,
    revision: 1,
  };
  snapshot.projects = [project];
  bridge.projects.mockResolvedValue([project]);
  const delayed = deferred<ConversationStartReceipt>();
  bridge.startConversation.mockReturnValueOnce(delayed.promise);
  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: project.name }));
  fireEvent.click(await screen.findByRole("button", { name: "项目中新建会话" }));
  const first = await screen.findByLabelText("第一条消息");
  replaceComposerText(first, "draft made before archive");
  act(() =>
    emit({ sequence: 1, event: { type: "project.updated", project: { ...project, archived: true, revision: 2 } } }),
  );
  expect(await screen.findByText("Project to archive · 已归档")).toBeVisible();
  expect(composerText(first)).toBe("draft made before archive");
  const profile = snapshot.agents[0]!;
  act(() => emit({ sequence: 2, event: { type: "agent.updated", agent: { ...profile, archived: true } } }));
  expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeDisabled();
  expect(composerText(first)).toBe("draft made before archive");
  act(() => emit({ sequence: 3, event: { type: "agent.updated", agent: profile } }));
  await waitFor(() => expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "发送并开始会话" }));
  expect(bridge.startConversation).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      projectId: project.id,
      input: "draft made before archive",
    }),
  );
  delayed.resolve(receipt(bridge.startConversation.mock.calls[0][0]));
});

it("stages an image-only first message before calling the original atomic start operation", async () => {
  const { bridge } = setup();
  bridge.workbenchPreferences.mockResolvedValue({
    preferences: { revision: 0, defaultAgentId: "a", defaultCwd: "/workspace", onboardingHandled: true },
    nativeDefaults: { codexConfig: "/config", codexAuth: "/auth", claudeConfig: "/claude" },
  });
  const staged = deferred<{ id: string }>();
  bridge.uploadConversationImage.mockReturnValue(staged.promise);
  bridge.startConversation.mockImplementation(async (intent) => {
    const result = receipt(intent);
    return { ...result, execution: { ...result.execution, images: intent.images } };
  });
  render(<Workbench bridge={bridge} />);
  const field = await screen.findByLabelText("第一条消息");
  const send = screen.getByRole("button", { name: "发送并开始会话" });
  expect(send).toBeDisabled();
  const paste = () =>
    fireEvent.paste(field, {
      clipboardData: {
        files: [new File(["test"], "first.png", { type: "image/png" })],
        getData: () => "",
      },
    });
  paste();
  await waitFor(() => expect(send).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "移除图片 1" }));
  expect(send).toBeDisabled();
  expect(bridge.uploadConversationImage).not.toHaveBeenCalled();
  paste();
  expect(send).toBeEnabled();
  fireEvent.click(send);
  await waitFor(() => expect(bridge.uploadConversationImage).toHaveBeenCalledOnce());
  expect(bridge.startConversation).not.toHaveBeenCalled();
  const upload = bridge.uploadConversationImage.mock.calls[0]![0];
  await act(async () => staged.resolve({ id: upload.id }));
  await waitFor(() =>
    expect(bridge.startConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: upload.conversationId,
        id: upload.firstMessage?.requestId,
        executionId: upload.firstMessage?.executionId,
        input: "",
        images: [{ kind: "upload", id: upload.id }],
      }),
    ),
  );
  expect(bridge.startConversation).toHaveBeenCalledOnce();
});

it("only shows the actual fallback title after a confirmed naming failure", async () => {
  const { ConversationView } = await import("../conversation");
  const { bridge } = setup();
  render(
    <ConversationView
      bridge={bridge}
      agent={{ id: "a", engine: "codex", name: "助手" }}
      conversation={{
        id: "c",
        agentId: "a",
        cwd: "/workspace",
        title: "简短名称",
        titleSource: "automatic",
        titleGeneration: {
          executionId: "e",
          state: "failed",
          startedAt: "2026-12-21T00:00:00Z",
          finishedAt: "2026-12-21T00:00:01Z",
          stopConfirmed: true,
          error: "诊断示例",
        },
      }}
      executions={[
        {
          id: "e",
          conversationId: "c",
          agentId: "a",
          attempts: 1,
          input: "first",
          output: "reply",
          status: "completed",
        },
      ]}
      canSend
      canStartInOtherDirectory={false}
      agentBlocked={false}
    />,
  );
  expect(screen.getByRole("heading", { name: "简短名称" })).toBeVisible();
  expect(screen.queryByText(/已按首条成功回复/)).not.toBeInTheDocument();
  expect(screen.queryByText(/诊断示例/)).not.toBeInTheDocument();
  expect(screen.getByLabelText("消息")).toHaveAttribute("contenteditable", "true");
});

it("shows Agent choices without a popup, and blocks inactive or locked selections", async () => {
  const { QuickAgentSelector } = await import("./agent-selector");
  const props = {
    id: "agent-select-test",
    value: "a",
    agents: [
      { id: "a", name: "测试助理", engine: "codex" },
      { id: "b", name: "第二助理", engine: "codex" },
    ],
    disabled: false,
    active: true,
    onChange: vi.fn(),
  };
  const view = render(<QuickAgentSelector {...props} />);
  expect(screen.getByRole("radio", { name: "测试助理 · Codex", checked: true })).toBeVisible();
  const second = screen.getByRole("radio", { name: "第二助理 · Codex" });
  fireEvent.click(second);
  expect(props.onChange).toHaveBeenCalledWith("b");
  view.rerender(<QuickAgentSelector {...props} active={false} />);
  expect(second).toBeDisabled();
  fireEvent.click(second);
  expect(props.onChange).toHaveBeenCalledTimes(1);
  view.rerender(<QuickAgentSelector {...props} disabled />);
  expect(second).toBeDisabled();
});

it("keeps an embedded draft without its own cancel callback and does not expose a duplicate discard action", () => {
  const { bridge, snapshot } = setup();
  const client = new QuickConversationClient(bridge);
  client.connect({ status: "ready", instanceId: "runtime" });
  client.begin("embedded", "a", {
    revision: 0,
    defaultAgentId: "a",
    defaultCwd: "/workspace",
    onboardingHandled: true,
  });
  render(
    <QuickConversation
      client={client}
      draftKey="embedded"
      snapshot={snapshot}
      ready={false}
      onCreated={vi.fn()}
      onConfigure={vi.fn()}
      onReloadDefaults={async () => undefined}
    />,
  );
  expect(screen.queryByRole("button", { name: "新会话更多操作" })).toBeNull();
  replaceComposerText(screen.getByLabelText("第一条消息"), "embedded draft");
  expect(client.getState().drafts.get("embedded")?.text).toBe("embedded draft");
});

it("waits for the browser cover before showing the discard menu and releases it if the page leaves", async () => {
  const { bridge, snapshot } = setup();
  const client = new QuickConversationClient(bridge);
  client.connect({ status: "ready", instanceId: "runtime" });
  client.begin("covered", "a", { revision: 0, defaultAgentId: "a", defaultCwd: "/workspace", onboardingHandled: true });
  const cover = deferred<() => void>();
  const release = vi.fn();
  const view = render(
    <QuickConversation
      client={client}
      draftKey="covered"
      snapshot={snapshot}
      ready
      onCancel={vi.fn()}
      onCreated={vi.fn()}
      onConfigure={vi.fn()}
      onReloadDefaults={async () => undefined}
      preparePresentation={() => cover.promise}
    />,
  );
  fireEvent.keyDown(screen.getByRole("button", { name: "新会话更多操作" }), { key: "Enter" });
  expect(screen.queryByRole("menuitem", { name: "丢弃草稿" })).toBeNull();
  view.unmount();
  await act(async () => cover.resolve(release));
  expect(release).toHaveBeenCalledOnce();
  expect(bridge.startConversation).not.toHaveBeenCalled();
});

it("waits for a title-menu native cover and releases it when the owning conversation leaves", async () => {
  const { bridge } = setup();
  const client = new ConversationTitlesClient(bridge);
  const covered = deferred<() => void>();
  const release = vi.fn();
  const props = {
    client,
    conversation: { id: "c", agentId: "a", cwd: "/workspace", title: "原会话" },
    ready: true,
    menuItems: <span>其他操作</span>,
    preparePresentation: () => covered.promise,
  };
  const view = render(<RenameConversation {...props} active />);
  fireEvent.keyDown(screen.getByRole("button", { name: "会话更多操作" }), { key: "Enter" });
  expect(screen.queryByRole("menuitem", { name: "修改名称" })).not.toBeInTheDocument();
  view.rerender(<RenameConversation {...props} active={false} />);
  await act(async () => covered.resolve(release));
  expect(release).toHaveBeenCalledExactlyOnceWith();
  expect(screen.queryByRole("menuitem", { name: "修改名称" })).not.toBeInTheDocument();
  expect(bridge.renameConversation).not.toHaveBeenCalled();
});

it("applies Agent defaults from the first-message menu and clears its prior conversation override after receipt", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const { bridge } = setup();
  bridge.startConversation.mockImplementation(async (input) => receipt(input));
  bridge.saveConversationExecutionPreferences.mockRejectedValueOnce(
    Object.assign(Error("Agent revision conflict"), { statusCode: 409 }),
  );
  bridge.saveConversationExecutionPreferences.mockImplementation(async (input) => ({
    state: "accepted",
    intent: input,
    applied: { revision: input.expectedRevision + 1, model: input.model, reasoningEffort: input.reasoningEffort },
  }));
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "新建会话" }));
  const text = await screen.findByLabelText("第一条消息");
  replaceComposerText(text, "first after Agent setting");
  fireEvent.click(await screen.findByRole("button", { name: "模型与推理设置" }));
  const model = await screen.findByLabelText("模型");
  fireEvent.change(model, { target: { value: "old-conversation-override" } });
  fireEvent.click(screen.getByRole("button", { name: "应用于会话" }));
  fireEvent.change(model, { target: { value: "new-agent-default" } });
  fireEvent.keyDown(await screen.findByRole("button", { name: "更多应用方式" }), { key: "Enter" });
  fireEvent.keyDown(await screen.findByRole("menuitem", { name: "应用于 Agent" }), { key: "Enter" });
  await waitFor(() => expect(bridge.saveConversationExecutionPreferences).toHaveBeenCalledOnce());
  expect(bridge.saveConversationExecutionPreferences.mock.calls[0][0]).toMatchObject({
    agentId: "a",
    model: "new-agent-default",
    expectedRevision: 0,
  });
  await waitFor(() => expect(screen.getByRole("button", { name: "更多应用方式" })).toBeDisabled());
  expect(await screen.findByText("Agent 设置已变化，请重置修改后重新应用。")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "重置修改" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "更多应用方式" })).toBeEnabled());
  expect(model).toHaveValue("old-conversation-override");
  fireEvent.change(model, { target: { value: "new-agent-default" } });
  fireEvent.keyDown(screen.getByRole("button", { name: "更多应用方式" }), { key: "Enter" });
  fireEvent.keyDown(await screen.findByRole("menuitem", { name: "应用于 Agent" }), { key: "Enter" });
  await waitFor(() => expect(bridge.saveConversationExecutionPreferences).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(model).toHaveValue(""));
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await waitFor(() => expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "发送并开始会话" }));
  await waitFor(() => expect(bridge.startConversation).toHaveBeenCalledOnce());
  expect(bridge.startConversation.mock.calls[0][0].initialExecutionPreferences).toBeUndefined();
});

it("changes the selected Agent immediately while the binding is pending without showing configuration failure or enabling stale send", async () => {
  const { bridge, snapshot } = setup();
  snapshot.agents = [
    ...snapshot.agents,
    { id: "b", name: "测试第二助理", engine: "codex" },
    { id: "c", name: "第三助理", engine: "codex" },
  ];
  const second = deferred<{ agentId: string; configurationId: string | null }>();
  const third = deferred<{ agentId: string; configurationId: string | null }>();
  bridge.agentEngineConfiguration.mockImplementation(async (id) =>
    id === "b" ? second.promise : id === "c" ? third.promise : { agentId: id, configurationId: "profile" },
  );
  const client = new QuickConversationClient(bridge);
  client.connect({ status: "ready", instanceId: "runtime" });
  client.begin("draft", "a", { revision: 0, defaultAgentId: "a", defaultCwd: "/workspace", onboardingHandled: true });
  render(
    <QuickConversation
      client={client}
      draftKey="draft"
      snapshot={snapshot}
      ready
      onCreated={vi.fn()}
      onConfigure={vi.fn()}
      onReloadDefaults={async () => undefined}
    />,
  );
  const text = screen.getByLabelText("第一条消息");
  replaceComposerText(text, "保留草稿");
  const send = screen.getByRole("button", { name: "发送并开始会话" });
  await waitFor(() => expect(send).toBeEnabled());
  fireEvent.click(screen.getByRole("radio", { name: /测试第二助理/ }));
  expect(screen.getByRole("radio", { name: /测试第二助理/ })).toHaveAttribute("aria-checked", "true");
  expect(send).toBeDisabled();
  expect(screen.queryByRole("button", { name: "配置此 Agent" })).not.toBeInTheDocument();
  fireEvent.submit(screen.getByRole("form", { name: "开始新会话" }));
  expect(bridge.startConversation).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("radio", { name: /第三助理/ }));
  await act(async () => second.resolve({ agentId: "b", configurationId: null }));
  expect(send).toBeDisabled();
  expect(screen.queryByRole("button", { name: "配置此 Agent" })).not.toBeInTheDocument();
  await act(async () => third.resolve({ agentId: "c", configurationId: null }));
  expect(await screen.findByText("请先为此 Agent 选择引擎配置。")).toBeVisible();
  expect(composerText(text)).toBe("保留草稿");
});

it("rechecks the same Agent after selection round-trip and reconnect instead of reusing old confirmation", async () => {
  const { bridge, snapshot } = setup();
  snapshot.agents = [...snapshot.agents, { id: "b", name: "B 助理", engine: "codex" }];
  const pendingB = deferred<{ agentId: string; configurationId: string | null }>();
  const pendingA = deferred<{ agentId: string; configurationId: string | null }>();
  const reconnectedA = deferred<{ agentId: string; configurationId: string | null }>();
  bridge.agentEngineConfiguration
    .mockResolvedValueOnce({ agentId: "a", configurationId: "first-profile" })
    .mockReturnValueOnce(pendingB.promise)
    .mockReturnValueOnce(pendingA.promise)
    .mockReturnValueOnce(reconnectedA.promise);
  const client = new QuickConversationClient(bridge);
  client.connect({ status: "ready", instanceId: "runtime" });
  client.begin("draft", "a", { revision: 0, defaultAgentId: "a", defaultCwd: "/workspace", onboardingHandled: true });
  const props = {
    client,
    draftKey: "draft",
    snapshot,
    onCreated: vi.fn(),
    onConfigure: vi.fn(),
    onReloadDefaults: async () => undefined,
  };
  const view = render(<QuickConversation {...props} ready />);
  const text = screen.getByLabelText("第一条消息");
  replaceComposerText(text, "原草稿");
  const send = screen.getByRole("button", { name: "发送并开始会话" });
  await waitFor(() => expect(send).toBeEnabled());
  const original = screen.getByRole("radio", { name: /默认助理/ });
  const card = original.closest('[data-slot="card-content"]');
  expect(card).toHaveAttribute("aria-busy", "false");
  fireEvent.click(screen.getByRole("radio", { name: /B 助理/ }));
  fireEvent.click(original);
  expect(send).toBeDisabled();
  expect(card).toHaveAttribute("aria-busy", "true");
  expect(bridge.agentEngineConfiguration.mock.calls.map(([id]) => id)).toEqual(["a", "b", "a"]);
  fireEvent.submit(screen.getByRole("form", { name: "开始新会话" }));
  expect(bridge.startConversation).not.toHaveBeenCalled();
  await act(async () => pendingB.resolve({ agentId: "b", configurationId: "wrong-profile" }));
  expect(send).toBeDisabled();
  view.rerender(<QuickConversation {...props} ready={false} />);
  view.rerender(<QuickConversation {...props} ready />);
  await act(async () => pendingA.resolve({ agentId: "a", configurationId: "stale-profile" }));
  expect(send).toBeDisabled();
  expect(card).toHaveAttribute("aria-busy", "true");
  await act(async () => reconnectedA.resolve({ agentId: "a", configurationId: "current-profile" }));
  expect(send).toBeEnabled();
  expect(card).toHaveAttribute("aria-busy", "false");
  expect(composerText(text)).toBe("原草稿");
});

it("selects and removes paths in a real first-message composer and sends a path without opening an empty chat", async () => {
  const { bridge } = setup();
  bridge.workbenchPreferences.mockResolvedValue({
    preferences: { revision: 0, defaultAgentId: "a", defaultCwd: "/workspace", onboardingHandled: true },
    nativeDefaults: { codexConfig: "/config", codexAuth: "/auth", claudeConfig: "/claude" },
  });
  bridge.searchFirstConversationPaths.mockImplementation(async ({ conversationId }) => ({
    scope: { conversationId, cwd: "/workspace", root: "/workspace", scopeId: "a".repeat(64) },
    partial: false,
    entries: [{ path: "reports", kind: "directory" }],
  }));
  bridge.startConversation.mockImplementation(async (input) => receipt(input));
  render(<Workbench bridge={bridge} />);
  const editor = await screen.findByRole("textbox", { name: "第一条消息" });
  const send = screen.getByRole("button", { name: "发送并开始会话" });
  async function selectPath() {
    replaceComposerText(editor, "@reports");
    const candidate = await screen.findByRole("button", { name: "目录 · /workspace/reports" });
    fireEvent.click(candidate);
    expect(composerText(editor)).toBe("");
  }
  await selectPath();
  expect(bridge.searchFirstConversationPaths).toHaveBeenLastCalledWith(
    expect.objectContaining({ cwd: "/workspace", query: "reports" }),
  );
  expect(bridge.workspaceSearchPaths).not.toHaveBeenCalled();
  expect(bridge.createConversation).not.toHaveBeenCalled();
  expect(bridge.startConversation).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "移除路径引用 /workspace/reports" }));
  expect(send).toBeDisabled();
  await selectPath();
  expect(send).toBeEnabled();
  fireEvent.click(send);
  expect(await screen.findByRole("textbox", { name: "消息" })).toBeVisible();
  expect(bridge.startConversation).toHaveBeenCalledTimes(1);
  expect(bridge.startConversation).toHaveBeenCalledWith(
    expect.objectContaining({
      input: expect.stringContaining('目录 "/workspace/reports"'),
      pathReferences: { scopeId: "a".repeat(64), entries: [{ path: "reports", kind: "directory" }] },
    }),
  );
});

it("opens native discovery from the existing draft and returns to the same unsent text", async () => {
  const { bridge } = setup();
  render(<Workbench bridge={bridge} />);
  const editor = await screen.findByLabelText("第一条消息");
  replaceComposerText(editor, "原有草稿");
  fireEvent.keyDown(screen.getByRole("tab", { name: "原生" }), { key: "Enter" });
  fireEvent.click(
    await within(screen.getByRole("tabpanel", { name: "原生" })).findByRole("button", { name: "导入原生会话" }),
  );
  expect(await screen.findByRole("heading", { name: "导入原生会话" })).toBeVisible();
  expect(screen.queryByRole("form", { name: "开始新会话" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "返回原生会话" }));
  expect(composerText(screen.getByLabelText("第一条消息"))).toBe("原有草稿");
  expect(bridge.startConversation).not.toHaveBeenCalled();
});
