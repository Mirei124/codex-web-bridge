import { composerText, replaceComposerText } from "./test-composer";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ConversationView } from "./features/conversation";
import { CreateAgent } from "./features/create-forms";
import { ActivityPanel } from "./features/requests";
import { Workbench } from "./Workbench";
import { deferred, emptySnapshot, makeBridge } from "./test-bridge";
import type { StoredExecution } from "@cwb/runtime-core";
const agent = { id: "a", engine: "codex", name: "研究助理" };
const conversation = { id: "c", agentId: "a", cwd: "/tmp/work", title: "项目讨论" };
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
describe("real workbench forms", () => {
  it("creates a named Agent with a fixed engine", async () => {
    const { bridge } = makeBridge();
    const created = vi.fn();
    const first = render(
      <CreateAgent bridge={bridge} engines={emptySnapshot().engines} onCreated={created} onCancel={() => {}} />,
    );
    fireEvent.change(screen.getByLabelText("名称"), { target: { value: "中文助理" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "创建 Agent" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "创建 Agent" }));
    await waitFor(() =>
      expect(bridge.setupAgent).toHaveBeenCalledWith(expect.objectContaining({ engine: "codex", name: "中文助理" })),
    );
    first.unmount();
  });
  it("does not send IME confirmation or Shift+Enter and preserves new typing while a message is submitting", async () => {
    const { bridge } = makeBridge();
    const sent = deferred<StoredExecution>();
    bridge.sendMessage.mockReturnValue(sent.promise);
    render(
      <ConversationView
        bridge={bridge}
        agent={agent}
        conversation={conversation}
        executions={[]}
        canSend
        canStartInOtherDirectory
        agentBlocked={false}
      />,
    );
    const input = screen.getByLabelText("消息");
    replaceComposerText(input, "正在输入中文");
    fireEvent.keyDown(input, { key: "Enter", isComposing: true, keyCode: 229 });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(bridge.sendMessage).not.toHaveBeenCalled();
    expect(composerText(input)).toBe("正在输入中文\n");
    fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
    await waitFor(() => expect(bridge.sendMessage).toHaveBeenCalledTimes(1));
    replaceComposerText(input, "下一条消息");
    sent.resolve({ id: "e", conversationId: "c", agentId: "a", input: "正在输入中文", status: "queued", attempts: 0 });
    await waitFor(() => expect(screen.getByRole("button", { name: "发送" })).not.toBeDisabled());
    expect(composerText(input)).toBe("下一条消息");
    replaceComposerText(input, "");
    fireEvent.keyDown(input, { key: "z", ctrlKey: true });
    expect(composerText(input)).toBe("下一条消息");
  });
  it("blocks sending across the same Agent's conversations when another execution is unknown", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 600));
    const { bridge } = makeBridge({
      ...emptySnapshot(),
      agents: [agent],
      conversations: [conversation, { id: "other", agentId: "a", cwd: "/tmp" }],
      executions: [
        { id: "unknown", conversationId: "other", agentId: "a", input: "旧工作", status: "unknown", attempts: 1 },
      ],
    });
    render(
      <React.StrictMode>
        <Workbench bridge={bridge} />
      </React.StrictMode>,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "新建会话" })).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "创建第一个 Agent" })).not.toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Agent" }), { button: 0, ctrlKey: false });
    fireEvent.click(screen.getByRole("button", { name: /研究助理/ }));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "对话" }), { button: 0, ctrlKey: false });
    fireEvent.click(screen.getByRole("button", { name: "项目讨论" }));
    expect(await screen.findByLabelText("消息")).toHaveAttribute("contenteditable", "false");
    fireEvent.click(await screen.findByRole("button", { name: "活动与审批" }));
    expect(await screen.findByRole("button", { name: "核对状态" })).toBeInTheDocument();
  });
  it("filters native approval choices and submits structured input without raw JSON editing", async () => {
    const { bridge } = makeBridge();
    const rendered = render(
      <ActivityPanel
        bridge={bridge}
        executions={[]}
        requests={[
          {
            executionId: "e",
            conversationId: "c",
            requestId: 77,
            method: "item/commandExecution/requestApproval",
            params: { command: "echo hello", cwd: "/tmp", availableDecisions: ["decline", "cancel"] },
            state: "pending",
            attempt: 1,
            nativeTurnId: "turn",
          },
        ]}
      />,
    );
    expect(screen.queryByRole("button", { name: "允许本次" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "拒绝" }));
    await waitFor(() =>
      expect(bridge.respond).toHaveBeenCalledWith({
        executionId: "e",
        requestId: 77,
        attempt: 1,
        nativeTurnId: "turn",
        decision: "decline",
      }),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "拒绝" })).toBeDisabled());
    rendered.unmount();
    render(
      <ActivityPanel
        bridge={bridge}
        executions={[]}
        requests={[
          {
            executionId: "e",
            conversationId: "c",
            requestId: "77",
            method: "item/tool/requestUserInput",
            params: { questions: [{ id: "q", question: "选择方向", isOther: true, options: [{ label: "继续" }] }] },
            state: "pending",
            attempt: 1,
            nativeTurnId: "turn",
          },
        ]}
      />,
    );
    fireEvent.change(screen.getByLabelText("选择方向"), { target: { value: "__custom__" } });
    fireEvent.change(screen.getByLabelText("其他回答"), { target: { value: "新的方向" } });
    fireEvent.click(screen.getByRole("button", { name: "提交回答" }));
    await waitFor(() =>
      expect(bridge.respond).toHaveBeenCalledWith({
        executionId: "e",
        requestId: "77",
        attempt: 1,
        nativeTurnId: "turn",
        answers: { q: ["新的方向"] },
      }),
    );
  });
});

describe("conversation directory switch", () => {
  it("opens a separate blank draft while the original conversation is running", async () => {
    window.history.replaceState(null, "", "#/welcome");
    const snapshot = emptySnapshot();
    snapshot.agents = [agent];
    snapshot.conversations = [conversation];
    snapshot.executions = [
      { id: "e", conversationId: "c", agentId: "a", input: "old", status: "running", attempts: 1 },
    ];
    const { bridge } = makeBridge(snapshot);
    bridge.agentEngineConfiguration.mockResolvedValue({ agentId: "a", configurationId: "profile" });
    bridge.chooseDirectory.mockResolvedValueOnce(undefined);
    render(<Workbench bridge={bridge} />);
    fireEvent.click(await screen.findByRole("button", { name: conversation.title }));
    const openDirectory = async () => {
      fireEvent.keyDown(await screen.findByRole("button", { name: "会话更多操作" }), { key: "Enter" });
      fireEvent.click(await screen.findByRole("menuitem", { name: "在其他目录新建会话" }));
    };
    await openDirectory();
    await waitFor(() => expect(bridge.chooseDirectory).toHaveBeenCalledOnce());
    expect(screen.queryByLabelText("第一条消息")).not.toBeInTheDocument();
    await openDirectory();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    replaceComposerText(await screen.findByLabelText("第一条消息"), "Discarded directory draft");
    fireEvent.keyDown(screen.getByRole("button", { name: "新会话更多操作" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "丢弃草稿" }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(bridge.startConversation).not.toHaveBeenCalled();
    expect(await screen.findByLabelText("消息")).toBeInTheDocument();
    await openDirectory();
    const draft = await screen.findByLabelText("第一条消息");
    expect(composerText(draft)).toBe("");
    expect(screen.getByText(/沿用.*未归项目/)).toBeVisible();
    expect(bridge.startConversation).not.toHaveBeenCalled();
    expect(bridge.changeDirectory).not.toHaveBeenCalled();
    expect(screen.queryByRole("radiogroup", { name: "Agent" })).not.toBeInTheDocument();
    const path = screen.getByRole("textbox", { name: /工作目录/ });
    expect(path).toHaveValue("/tmp/chosen");
    fireEvent.change(path, { target: { value: "/tmp/manual-fork" } });
    bridge.selectPrimarySource.mockImplementation(async ({ purpose, path }) => ({
      instanceId: "test-runtime",
      purpose,
      path,
    }));
    replaceComposerText(draft, "new first message");
    await waitFor(() => expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "发送并开始会话" }));
    await waitFor(() => expect(bridge.startConversation).toHaveBeenCalledOnce());
    const intent = bridge.startConversation.mock.calls[0][0];
    expect(intent).toMatchObject({ agentId: "a", cwd: "/tmp/manual-fork" });
    expect(intent.conversationId).not.toBe("c");
    expect(intent).not.toHaveProperty("projectId");
    expect(conversation.cwd).toBe("/tmp/work");
  });
});

describe("native steering composer", () => {
  const running: StoredExecution = {
    id: "e",
    conversationId: "c",
    agentId: "a",
    input: "original",
    status: "running",
    attempts: 1,
    nativeTurnId: "turn",
  };
  it("offers an explicit action for only the selected running turn and preserves newer typing", async () => {
    const { bridge } = makeBridge();
    const accepted = deferred<Awaited<ReturnType<typeof bridge.steerMessage>>>();
    bridge.steerMessage.mockReturnValue(accepted.promise);
    render(
      <ConversationView
        bridge={bridge}
        agent={agent}
        conversation={conversation}
        executions={[running]}
        canSend
        canStartInOtherDirectory
        agentBlocked={false}
      />,
    );
    const append = screen.getByRole("button", { name: "追加到当前回合" });
    expect(append).toBeDisabled();
    expect(append).toHaveAttribute("type", "button");
    expect(append).toHaveClass("rounded-full");
    expect(append).not.toHaveTextContent("追加到当前回合");
    expect(append.querySelector("svg.lucide-corner-up-right")).toBeInTheDocument();
    replaceComposerText(screen.getByLabelText("消息"), "补充");
    expect(append).toBeEnabled();
    act(() => append.focus());
    expect(append).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("追加到当前回合");
    fireEvent.click(append);
    await waitFor(() => expect(bridge.steerMessage).toHaveBeenCalledTimes(1));
    expect(bridge.steerMessage.mock.calls[0][0]).toMatchObject({
      executionId: "e",
      conversationId: "c",
      attempt: 1,
      nativeTurnId: "turn",
      input: "补充",
    });
    expect(bridge.sendMessage).not.toHaveBeenCalled();
    replaceComposerText(screen.getByLabelText("消息"), "新草稿");
    accepted.resolve({ ...bridge.steerMessage.mock.calls[0][0], nativeThreadId: "native", state: "accepted" });
    await waitFor(() => expect(screen.getByRole("button", { name: "追加到当前回合" })).not.toBeDisabled());
    expect(composerText(screen.getByLabelText("消息"))).toBe("新草稿");
  });
  it("keeps a draft after HTTP succeeds but the native steering result is rejected", async () => {
    const { bridge } = makeBridge();
    bridge.steerMessage.mockImplementation(async (input) => ({
      ...input,
      nativeThreadId: "native",
      state: "rejected",
      error: "Native rejected append",
    }));
    render(
      <ConversationView
        bridge={bridge}
        agent={agent}
        conversation={conversation}
        executions={[running]}
        canSend
        canStartInOtherDirectory
        agentBlocked={false}
      />,
    );
    replaceComposerText(screen.getByLabelText("消息"), "保留的补充");
    fireEvent.click(screen.getByRole("button", { name: "追加到当前回合" }));
    await screen.findByText("Native rejected append");
    expect(composerText(screen.getByLabelText("消息"))).toBe("保留的补充");
    expect(screen.getByRole("button", { name: "追加到当前回合" })).not.toBeDisabled();
    expect(screen.queryByText(/追加确认中断/)).not.toBeInTheDocument();
  });
  it.each(["unknown", "sending"] as const)(
    "preserves the draft and blocks duplicate submission for a resolved %s steering result",
    async (state) => {
      const { bridge } = makeBridge();
      bridge.steerMessage.mockImplementation(async (input) => ({ ...input, nativeThreadId: "native", state }));
      render(
        <ConversationView
          bridge={bridge}
          agent={agent}
          conversation={conversation}
          executions={[running]}
          canSend
          canStartInOtherDirectory
          agentBlocked={false}
        />,
      );
      replaceComposerText(screen.getByLabelText("消息"), "不重复发送");
      fireEvent.click(screen.getByRole("button", { name: "追加到当前回合" }));
      await screen.findByText(/追加确认中断/);
      expect(composerText(screen.getByLabelText("消息"))).toBe("不重复发送");
      expect(screen.getByRole("button", { name: "追加到当前回合" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
      fireEvent.submit(screen.getByRole("form", { name: "发送消息" }));
      expect(bridge.sendMessage).not.toHaveBeenCalled();
      expect(bridge.steerMessage).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.getByRole("button", { name: "不再重发此条，继续会话" })).not.toBeDisabled());
      fireEvent.click(screen.getByRole("button", { name: "不再重发此条，继续会话" }));
      expect(composerText(screen.getByLabelText("消息"))).toBe("");
      expect(bridge.steerMessage).toHaveBeenCalledTimes(1);
      expect(bridge.sendMessage).not.toHaveBeenCalled();
      expect(screen.queryByText(/追加确认中断/)).not.toBeInTheDocument();
    },
  );
  it("keeps the draft editable after an explicit ended-turn rejection", async () => {
    const { bridge } = makeBridge();
    bridge.steerMessage.mockRejectedValue(Object.assign(new Error("Target turn ended"), { statusCode: 409 }));
    render(
      <ConversationView
        bridge={bridge}
        agent={agent}
        conversation={conversation}
        executions={[running]}
        canSend
        canStartInOtherDirectory
        agentBlocked={false}
      />,
    );
    replaceComposerText(screen.getByLabelText("消息"), "补充");
    fireEvent.click(screen.getByRole("button", { name: "追加到当前回合" }));
    await screen.findByText("Target turn ended");
    expect(composerText(screen.getByLabelText("消息"))).toBe("补充");
    expect(screen.getByRole("button", { name: "追加到当前回合" })).not.toBeDisabled();
    expect(screen.queryByText(/追加确认中断/)).not.toBeInTheDocument();
  });
  it("does not resend under a new UUID after a lost host response", async () => {
    const { bridge } = makeBridge();
    bridge.steerMessage.mockRejectedValue(new Error("response lost"));
    render(
      <ConversationView
        bridge={bridge}
        agent={agent}
        conversation={conversation}
        executions={[running]}
        canSend
        canStartInOtherDirectory
        agentBlocked={false}
      />,
    );
    replaceComposerText(screen.getByLabelText("消息"), "可能已追加");
    fireEvent.click(screen.getByRole("button", { name: "追加到当前回合" }));
    await screen.findByText(/追加确认中断/);
    replaceComposerText(screen.getByLabelText("消息"), "可能已追加");
    expect(screen.getByRole("button", { name: "追加到当前回合" })).toBeDisabled();
    expect(bridge.steerMessage).toHaveBeenCalledTimes(1);
    expect(bridge.snapshot).toHaveBeenCalled();
  });
});

it("stops the original execution and withdraws a distinct queued message without sending the composer draft", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const active: StoredExecution = {
    id: "running",
    conversationId: "c",
    agentId: "a",
    status: "running",
    attempts: 1,
    attemptStartedAt: new Date(Date.now() - 5000).toISOString(),
    input: "已执行",
  };
  const queued: StoredExecution = { ...active, id: "queued", status: "queued", attempts: 0, input: "排队消息" };
  const { bridge } = makeBridge({
    ...emptySnapshot(),
    agents: [agent],
    conversations: [conversation],
    executions: [active, queued],
  });
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "项目讨论" }));
  const composer = await screen.findByRole("textbox", { name: "消息" });
  replaceComposerText(composer, "正在编辑的草稿");
  const stop = await screen.findByRole("button", { name: "停止当前执行" });
  expect(stop.closest('[data-slot="composer-activity"]')).toBeVisible();
  expect(screen.getByText(/本轮已运行/)).toBeVisible();
  fireEvent.click(stop);
  await waitFor(() => expect(bridge.cancelExecution).toHaveBeenCalledWith("running"));
  screen.getByText("1 条消息排队中").closest("details")!.open = true;
  const withdraw = screen.getByRole("button", { name: "取消任务" });
  await waitFor(() => expect(withdraw).toBeEnabled());
  fireEvent.click(withdraw);
  await waitFor(() => expect(bridge.cancelExecution).toHaveBeenLastCalledWith("queued"));
  expect(composerText(composer)).toBe("正在编辑的草稿");
  expect(bridge.sendMessage).not.toHaveBeenCalled();
});

describe("persisted pending response state", () => {
  it("keeps submitted responses disabled on a new view and blocks session directory grants", () => {
    const { bridge } = makeBridge();
    const pending = {
      executionId: "e",
      conversationId: "c",
      requestId: 77,
      method: "item/commandExecution/requestApproval",
      params: { command: "printf" },
      attempt: 1,
      nativeTurnId: "turn",
      state: "submitted" as const,
    };
    const view = render(<ActivityPanel bridge={bridge} executions={[]} requests={[pending]} />);
    expect(screen.getByRole("button", { name: "允许本次" })).toBeDisabled();
    view.unmount();
    render(
      <ActivityPanel
        bridge={bridge}
        executions={[]}
        requests={[
          {
            ...pending,
            state: "pending",
            method: "item/fileChange/requestApproval",
            params: { grantRoot: "/private" },
          },
        ]}
      />,
    );
    expect(screen.getByRole("button", { name: "允许本次" })).toBeDisabled();
    expect(screen.getByText("该申请涉及会话目录授权，当前尚不支持批准。")).not.toBeVisible();
    screen.getByText(/查看原请求/).closest("details")!.open = true;
    expect(screen.getByText("该申请涉及会话目录授权，当前尚不支持批准。")).toBeVisible();
    expect(bridge.respond).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "拒绝" })).not.toBeDisabled();
  });
});
it("keeps server-projected group and worker conversations out of ordinary private chat navigation", async () => {
  const { bridge } = makeBridge({
    ...emptySnapshot(),
    agents: [agent],
    conversations: [
      conversation,
      {
        ...conversation,
        id: "group",
        title: "群专用不可写",
        purpose: { kind: "group-member", groupId: "g", memberId: "m" },
      },
      {
        ...conversation,
        id: "worker",
        title: "远端worker不可写",
        purpose: { kind: "group-worker", groupId: "foreign", memberId: "worker" },
      },
    ],
  });
  render(<Workbench bridge={bridge} />);
  await screen.findByRole("button", { name: "项目讨论" });
  expect(screen.queryByRole("button", { name: "群专用不可写" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "远端worker不可写" })).not.toBeInTheDocument();
});

describe("dashboard navigation layout", () => {
  it("keeps the selected conversation and draft while filtering and collapsing navigation", async () => {
    const f = makeBridge({
      ...emptySnapshot(),
      agents: [agent],
      conversations: [conversation, { ...conversation, id: "other", title: "另一段工作" }],
    });
    f.bridge.agentEngineConfiguration.mockResolvedValue({ agentId: "a", configurationId: "profile" });
    render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
    fireEvent.click(await screen.findByRole("button", { name: "项目讨论" }));
    const message = await screen.findByRole("textbox", { name: "消息" });
    await waitFor(() => expect(message).toHaveAttribute("contenteditable", "true"));
    replaceComposerText(message, "尚未发送的草稿");
    fireEvent.click(screen.getByRole("button", { name: "搜索工作区" }));
    const search = await screen.findByLabelText("搜索会话、项目、Agent、文档或功能页面");
    fireEvent.change(search, { target: { value: "另一段" } });
    expect(await screen.findByRole("button", { name: /另一段工作.*会话/ })).toBeVisible();
    fireEvent.keyDown(search, { key: "Escape" });
    await waitFor(() => expect(search).not.toBeInTheDocument());
    expect(screen.getByRole("heading", { name: "项目讨论" })).toBeVisible();
    expect(composerText(message)).toBe("尚未发送的草稿");
    fireEvent.click(screen.getByRole("button", { name: "收起导航" }));
    expect(screen.getByRole("button", { name: "展开导航" })).toHaveAttribute("aria-expanded", "false");
    expect(composerText(message)).toBe("尚未发送的草稿");
    expect(screen.getByRole("button", { name: "默认设置" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "展开导航" }));
    expect(screen.getByRole("button", { name: "项目讨论" })).toHaveAttribute("aria-current", "page");
    expect(f.bridge.sendMessage).not.toHaveBeenCalled();
  });
  it("keeps an existing conversation draft editable offline and waits for an explicit send after reconnect", async () => {
    const f = makeBridge({
      ...emptySnapshot(),
      agents: [agent],
      conversations: [conversation, { ...conversation, id: "other", title: "另一段工作" }],
    });
    f.bridge.agentEngineConfiguration.mockResolvedValue({ agentId: "a", configurationId: "profile" });
    render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
    fireEvent.click(await screen.findByRole("button", { name: "项目讨论" }));
    const message = await screen.findByRole("textbox", { name: "消息" });
    replaceComposerText(message, "连接时编辑的草稿");
    await waitFor(() => expect(screen.getByRole("button", { name: "发送" })).toBeEnabled());
    const connection = (status: "ready" | "failed") =>
      act(() => {
        for (const receive of f.states) receive({ status, instanceId: "test-runtime" });
      });

    connection("failed");
    expect(message).toHaveAttribute("contenteditable", "true");
    replaceComposerText(message, "断线后编辑的草稿");
    expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
    fireEvent.submit(message.closest("form")!);
    fireEvent.click(screen.getByRole("button", { name: "另一段工作" }));
    expect(composerText(await screen.findByRole("textbox", { name: "消息" }))).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "项目讨论" }));
    expect(composerText(await screen.findByRole("textbox", { name: "消息" }))).toBe("断线后编辑的草稿");
    expect(f.bridge.sendMessage).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("tab", { name: "项目讨论" })).getByTitle("关闭标签"));
    expect(screen.queryByRole("tab", { name: "项目讨论" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "项目讨论" }));
    const reopened = await screen.findByRole("textbox", { name: "消息" });
    expect(composerText(reopened)).toBe("");
    replaceComposerText(reopened, "重连前重写的草稿");

    connection("ready");
    await waitFor(() => expect(screen.getByRole("button", { name: "发送" })).toBeEnabled());
    expect(composerText(screen.getByRole("textbox", { name: "消息" }))).toBe("重连前重写的草稿");
    expect(f.bridge.sendMessage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() =>
      expect(f.bridge.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ conversationId: "c", input: "重连前重写的草稿" }),
      ),
    );
    expect(f.bridge.sendMessage).toHaveBeenCalledOnce();
  });
  it("routes the welcome shortcuts to real pages without adding Dashboard native controls", async () => {
    const f = makeBridge({ ...emptySnapshot(), agents: [agent], conversations: [conversation] });
    render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
    const shortcut = await screen.findByRole("button", { name: /知识库 浏览工作资料/ });
    fireEvent.click(shortcut);
    expect(await screen.findByRole("heading", { name: "知识库" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "本机服务" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "会话" }));
    fireEvent.click(screen.getByRole("button", { name: "搜索工作区" }));
    const search = await screen.findByLabelText("搜索会话、项目、Agent、文档或功能页面");
    fireEvent.change(search, { target: { value: "不存在" } });
    expect(await screen.findByText("没有匹配的已知条目。")).toBeVisible();
    expect(search).toHaveValue("不存在");
  });
});

it("surfaces a configuration conflict in pending work and resumes the original execution from its conversation", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const snapshot = emptySnapshot();
  snapshot.agents = [agent];
  snapshot.conversations = [conversation];
  snapshot.executions = [
    {
      id: "original",
      conversationId: conversation.id,
      agentId: agent.id,
      status: "configuration-blocked",
      attempts: 0,
      input: "original queued text",
      error: "model needs change",
    },
  ];
  const { bridge } = makeBridge(snapshot);
  bridge.continueConfigurationConflict.mockImplementation(async () => ({
    ...snapshot.executions[0],
    status: "queued",
  }));
  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "待处理 1 项" }));
  fireEvent.click(await screen.findByRole("button", { name: /启动配置冲突/ }));
  expect(await screen.findByText(/等待修正配置.*model needs change/)).toBeVisible();
  fireEvent.click(await screen.findByRole("button", { name: "修正后继续原消息" }));
  await waitFor(() => expect(bridge.continueConfigurationConflict).toHaveBeenCalledExactlyOnceWith("original"));
  expect(bridge.sendMessage).not.toHaveBeenCalled();
});

it("opens a paused Agent from its conversation, accepts a message into queue and resumes from details", async () => {
  const paused = { ...agent, manuallyPaused: true };
  const snapshot = { ...emptySnapshot(), agents: [paused], conversations: [conversation] };
  const f = makeBridge(snapshot);
  f.bridge.agentEngineConfiguration.mockResolvedValue({ agentId: agent.id, configurationId: "profile" });
  f.bridge.setAgentPaused.mockImplementation(async ({ paused }) => {
    const updated = { ...agent, manuallyPaused: paused };
    f.bridge.snapshot.mockResolvedValue({ ...snapshot, agents: [updated] });
    return updated;
  });
  render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: conversation.title }));
  expect(await screen.findByText(/已手动暂停，新任务会排队/)).toBeVisible();
  replaceComposerText(screen.getByRole("textbox", { name: "消息" }), "进入暂停队列");
  const send = screen.getByRole("button", { name: "发送" });
  await waitFor(() => expect(send).toBeEnabled());
  fireEvent.click(send);
  await waitFor(() =>
    expect(f.bridge.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: conversation.id, input: "进入暂停队列" }),
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "前往 Agent 详情" }));
  fireEvent.keyDown(await screen.findByRole("button", { name: "Agent 更多操作" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "恢复 Agent" }));
  await waitFor(() => expect(screen.queryByText("已手动暂停，新任务排队等待恢复。")).not.toBeInTheDocument());
  expect(f.bridge.setAgentPaused).toHaveBeenCalledExactlyOnceWith({ agentId: agent.id, paused: false });
});

it("shares a conversation's tool draft across the Agent, filters resources and discards only on confirmed library jump", async () => {
  const first = { id: "selected-skill", revision: 1, name: "已启用阅读", sourceRoot: "/read", kind: "skill" as const };
  const next = { ...first, id: "second-skill", name: "备用搜索", sourceRoot: "/search" };
  const other = { ...conversation, id: "other-tools", title: "其他会话" };
  const f = makeBridge({ ...emptySnapshot(), agents: [agent], conversations: [conversation, other] });
  f.bridge.skillResources.mockResolvedValue([next, first]);
  f.bridge.agentResources.mockResolvedValue({ agentId: agent.id, revision: 1, resourceIds: [first.id] });
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
  await screen.findByRole("button", { name: conversation.title });
  const openTools = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Agent 设置" }));
    fireEvent.click(await screen.findByRole("button", { name: /研究助理/ }));
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Skills 与 MCP" }), { button: 0 });
  };
  await openTools();
  expect(screen.queryByRole("button", { name: "管理资源库" })).not.toBeInTheDocument();
  const reload = screen.getByRole("button", { name: "重新读取清单" });
  expect(reload.nextElementSibling).toHaveAccessibleName("Agent 更多操作");
  expect(screen.queryByRole("button", { name: "重新核对连接配置" })).not.toBeInTheDocument();
  const firstInput = await screen.findByRole("switch", { name: /已启用阅读/ });
  const skillSection = screen.getByRole("region", { name: "Skills" });
  expect(within(skillSection).getAllByRole("switch")[0]).toBe(firstInput);
  fireEvent.change(screen.getByRole("searchbox", { name: "搜索 Skills" }), { target: { value: "备用" } });
  expect(screen.queryByRole("switch", { name: /已启用阅读/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "仅看已启用" }));
  expect(screen.queryByRole("switch", { name: /备用搜索/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "仅看已启用" }));
  const draft = screen.getByRole("switch", { name: /备用搜索/ });
  await waitFor(() => expect(draft).toBeEnabled());
  fireEvent.click(draft);

  expect(await screen.findByRole("switch", { name: /备用搜索/ })).toBeChecked();
  expect(screen.getByText("有未保存的工具选择。")).toBeVisible();
  expect(f.bridge.selectAgentResources).not.toHaveBeenCalled();
  const reads = f.bridge.agentResources.mock.calls.length;
  fireEvent.click(reload);
  await waitFor(() => expect(f.bridge.agentResources.mock.calls.length).toBeGreaterThan(reads));
  expect(draft).toBeChecked();
  const search = screen.getByRole("searchbox", { name: "搜索 Skills" });
  fireEvent.change(search, { target: { value: "" } });
  expect(screen.getByRole("switch", { name: /已启用阅读/ })).toBeChecked();
  expect(draft).toBeChecked();
  const library = screen.getByRole("button", { name: "资源库" });
  fireEvent.click(library);
  expect(confirm).toHaveBeenCalledOnce();
  expect(screen.getByRole("switch", { name: /备用搜索/ })).toBeChecked();
  fireEvent.click(library);
  await screen.findByRole("heading", { name: "资源库" });
  expect(f.bridge.selectAgentResources).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "会话" }));
  await openTools();
  const clean = await screen.findByRole("switch", { name: /备用搜索/ });
  await waitFor(() => expect(clean).toBeEnabled());
  expect(clean).not.toBeChecked();
  fireEvent.click(clean);
  fireEvent.click(screen.getByRole("button", { name: "保存启用清单" }));
  expect(await screen.findByText("已保存，下轮启动时读取此清单。")).toBeVisible();
  expect(f.bridge.selectAgentResources).toHaveBeenCalledExactlyOnceWith({
    agentId: agent.id,
    expectedRevision: 1,
    resourceIds: [first.id, next.id],
  });
});

it("opens cwd-local files from the primary Workbench and preserves its preview through refresh and project movement", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const left = { ...conversation, cwd: "/repo/left", projectId: "old" };
  const right = { ...conversation, id: "right", cwd: "/repo/right", title: "右目录会话" };
  const scopes = {
    c: { conversationId: "c", cwd: left.cwd, root: left.cwd, scopeId: "a".repeat(64) },
    right: { conversationId: "right", cwd: right.cwd, root: right.cwd, scopeId: "b".repeat(64) },
  };
  const getScope = (id: string) => scopes[id as keyof typeof scopes];
  const f = makeBridge({ ...emptySnapshot(), agents: [agent], conversations: [left, right] });
  f.bridge.workspaceScope.mockImplementation(async ({ conversationId }) => getScope(conversationId));
  f.bridge.workspaceTree.mockImplementation(async ({ conversationId, path = "" }) => ({
    scope: getScope(conversationId),
    path,
    parent: path ? "" : null,
    entries:
      conversationId === "right"
        ? [{ name: "other.txt", path: "other.txt", kind: "file" }]
        : path
          ? [{ name: "ignored.txt", path: "child/ignored.txt", kind: "file" }]
          : [
              { name: ".hidden", path: ".hidden", kind: "file" },
              { name: "child", path: "child", kind: "directory" },
            ],
  }));
  let text = "首版文件正文";
  let deleted = false;
  f.bridge.workspaceFile.mockImplementation(async ({ conversationId, path }) => {
    if (deleted) throw Object.assign(Error("gone"), { statusCode: 404 });
    return { scope: getScope(conversationId), path, text, kind: "text", bytes: 0, hash: "c".repeat(64) };
  });
  render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "项目讨论" }));
  fireEvent.click(await screen.findByRole("button", { name: "文件" }));
  expect(await screen.findByText("主 Server · 工作目录 · /repo/left")).toBeVisible();
  expect(screen.queryByRole("button", { name: ".hidden" })).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: "显示点号文件" }));
  expect(screen.getByRole("button", { name: ".hidden" })).toBeVisible();
  expect(f.bridge.workspaceTree.mock.calls.map(([query]) => query.path)).toEqual([""]);
  fireEvent.click(screen.getByRole("button", { name: "child 目录" }));
  fireEvent.click(await screen.findByRole("button", { name: "ignored.txt" }));
  const preview = await screen.findByRole("region", { name: "文件内容" });
  preview.scrollTop = 150;
  text = "刷新后的文件正文";
  fireEvent.click(screen.getByRole("button", { name: "刷新工作区" }));
  await waitFor(() => expect(preview).toHaveTextContent("刷新后的文件正文"));
  expect(screen.getByRole("region", { name: "文件内容" })).toBe(preview);
  expect(preview.scrollTop).toBe(150);
  act(() =>
    f.emit({ sequence: 1, event: { type: "conversation.updated", conversation: { ...left, projectId: "moved" } } }),
  );
  await waitFor(() => expect(f.bridge.workspaceScope).toHaveBeenCalledTimes(3));
  expect(preview).toBeVisible();
  expect(screen.getByRole("button", { name: "ignored.txt" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "固定文件" }));
  expect(await screen.findByRole("tab", { name: "ignored.txt" })).toBeVisible();
  fireEvent.click(await screen.findByRole("button", { name: "右目录会话" }));
  fireEvent.click(await screen.findByRole("button", { name: "文件" }));
  expect(await screen.findByRole("button", { name: "other.txt" })).toBeVisible();
  expect(screen.getByRole("button", { name: "other.txt" })).toBeVisible();
  fireEvent.click(screen.getByRole("tab", { name: "ignored.txt" }));
  const fixed = (await screen.findByRole("region", { name: "文件内容" })).closest(
    ".workspace-dock-content",
  ) as HTMLElement;
  expect(within(fixed).getByText("主 Server · 工作目录 · /repo/left")).toBeVisible();
  deleted = true;
  fireEvent.click(within(fixed).getByRole("button", { name: "刷新工作区" }));
  expect(await screen.findByText("此文件已删除或移走。")).toBeVisible();
  expect(screen.getByRole("heading", { name: "child/ignored.txt" })).toBeVisible();
  expect(screen.queryByRole("region", { name: "文件内容" })).toBeNull();
});

it("adds cwd path references from the tree and @ search only after a choice, then sends the edited draft", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const left = { ...conversation, cwd: "/repo/left" };
  const right = { ...left, id: "right", title: "右侧草稿", cwd: "/repo/right" };
  const f = makeBridge({ ...emptySnapshot(), agents: [agent], conversations: [left, right] });
  const scope = (id: string) => ({
    conversationId: id,
    cwd: id === "c" ? left.cwd : right.cwd,
    root: id === "c" ? left.cwd : right.cwd,
    scopeId: (id === "c" ? "a" : "b").repeat(64),
  });
  f.bridge.agentEngineConfiguration.mockResolvedValue({ agentId: "a", configurationId: "profile" });
  f.bridge.workspaceScope.mockImplementation(async ({ conversationId }) => scope(conversationId));
  f.bridge.workspaceTree.mockImplementation(async ({ conversationId }) => ({
    scope: scope(conversationId),
    path: "",
    parent: null,
    entries: [{ path: "reports", name: "reports", kind: "directory" }],
  }));
  f.bridge.workspaceSearchPaths.mockImplementation(async ({ conversationId, query }) => ({
    scope: scope(conversationId),
    partial: false,
    entries: query === "needle file" ? [{ path: "inner/needle file.md", kind: "file" }] : [],
  }));
  render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "项目讨论" }));
  fireEvent.click(await screen.findByRole("button", { name: "文件" }));
  const referenceMenu = await screen.findByRole("button", { name: "引用路径 reports" });
  fireEvent.click(referenceMenu);
  expect(screen.getByRole("button", { name: "添加路径引用" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("同设备目标会话"), { target: { value: "right" } });
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  fireEvent.click(referenceMenu);
  expect(screen.getByLabelText("同设备目标会话")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("同设备目标会话"), { target: { value: "right" } });
  fireEvent.click(screen.getByRole("button", { name: "添加路径引用" }));
  expect(screen.getByText("路径已加入「右侧草稿」草稿。")).toBeVisible();
  expect(f.bridge.workspaceFile).not.toHaveBeenCalled();
  expect(f.bridge.sendMessage).not.toHaveBeenCalled();

  fireEvent.click(await screen.findByRole("button", { name: "右侧草稿" }));
  const message = await screen.findByRole("textbox", { name: "消息" });
  await waitFor(() => expect(message).toHaveAttribute("contenteditable", "true"));
  const referencedDir = screen.getByRole("button", { name: "移除路径引用 /repo/left/reports" });
  expect(referencedDir).toBeVisible();
  replaceComposerText(message, "查看 @needle file");
  const found = await screen.findByRole("button", { name: "文件 · /repo/right/inner/needle file.md" });
  expect(f.bridge.workspaceSearchPaths).toHaveBeenLastCalledWith({
    conversationId: "right",
    scopeId: scope("right").scopeId,
    query: "needle file",
  });
  expect(found).toHaveTextContent("needle file.md");
  fireEvent.keyDown(message, { key: "Enter", isComposing: true, keyCode: 229 });
  fireEvent.keyDown(message, { key: "Enter", keyCode: 229 });
  expect(composerText(message)).toBe("查看 @needle file");
  expect(f.bridge.sendMessage).not.toHaveBeenCalled();
  expect(found).not.toHaveFocus();
  fireEvent.keyDown(message, { key: "Enter" });
  expect(found).toHaveFocus();
  expect(f.bridge.sendMessage).not.toHaveBeenCalled();
  fireEvent.click(found);
  expect(composerText(message)).toBe("查看 ");
  fireEvent.click(screen.getByRole("button", { name: "移除路径引用 /repo/right/inner/needle file.md" }));
  expect(screen.queryByRole("button", { name: /移除路径引用.*needle/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await waitFor(() =>
    expect(f.bridge.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: "right",
        input: '查看 \n\n路径引用（执行设备上的绝对路径，按 JSON 字符串表示）\n- 目录 "/repo/left/reports"',
      }),
    ),
  );
  await waitFor(() => expect(screen.queryByRole("list", { name: "消息路径引用" })).toBeNull());
  expect(composerText(message)).toBe("");
  fireEvent.keyDown(message, { key: "z", ctrlKey: true });
  expect(composerText(message)).toBe("");

  replaceComposerText(message, "邮箱 me@example.com");
  fireEvent.keyDown(message, { key: "Enter" });
  await waitFor(() =>
    expect(f.bridge.sendMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        conversationId: "right",
        input: "邮箱 me@example.com",
      }),
    ),
  );
  expect(f.bridge.workspaceSearchPaths).toHaveBeenCalledTimes(1);
});

it("previews, sorts and retries only the failed pasted/dropped image before submitting one ordinary message", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const f = makeBridge({ ...emptySnapshot(), agents: [agent], conversations: [conversation] });
  f.bridge.agentEngineConfiguration.mockResolvedValue({ agentId: "a", configurationId: "profile" });
  f.bridge.uploadConversationImage.mockImplementationOnce(async ({ id }) => ({ id }));
  f.bridge.uploadConversationImage.mockRejectedValueOnce(Error("fixture upload interruption"));
  render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "项目讨论" }));
  const input = await screen.findByRole("textbox", { name: "消息" });
  await waitFor(() => expect(input).toHaveAttribute("contenteditable", "true"));
  const png = (name: string) => new File([name], name, { type: "image/png" });
  const send = screen.getByRole("button", { name: "发送" });
  expect(send).toBeDisabled();
  replaceComposerText(input, "  \n ");
  expect(send).toBeDisabled();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(f.bridge.sendMessage).not.toHaveBeenCalled();
  replaceComposerText(input, "");
  fireEvent.paste(input, { clipboardData: { files: [png("single.png")], getData: () => "" } });
  expect(send).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "移除图片 1" }));
  expect(send).toBeDisabled();
  expect(f.bridge.uploadConversationImage).not.toHaveBeenCalled();
  fireEvent.paste(input, { clipboardData: { files: [png("first.png"), png("remove.png")], getData: () => "" } });
  fireEvent.drop(input, { dataTransfer: { files: [png("other.png")], types: ["Files"] } });
  fireEvent.click(screen.getByRole("button", { name: "移除图片 2" }));
  fireEvent.click(screen.getByRole("button", { name: "前移图片 2" }));
  expect(
    within(screen.getByRole("list", { name: "待发送图片" }))
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual([expect.stringContaining("other.png"), expect.stringContaining("first.png")]);
  expect(f.bridge.uploadConversationImage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  const retry = await screen.findByRole("button", { name: "重试图片并发送" });
  expect(f.bridge.sendMessage).not.toHaveBeenCalled();
  fireEvent.click(retry);
  await waitFor(() => expect(f.bridge.sendMessage).toHaveBeenCalledOnce());
  const uploads = f.bridge.uploadConversationImage.mock.calls.map(([value]) => value);
  expect(uploads).toHaveLength(3);
  expect(uploads[2]).toEqual(uploads[1]);
  expect(f.bridge.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      conversationId: "c",
      input: "",
      images: [
        { kind: "upload", id: uploads[0]!.id },
        { kind: "upload", id: uploads[1]!.id },
      ],
    }),
  );
  await waitFor(() => expect(screen.queryByRole("list", { name: "待发送图片" })).toBeNull());
});

it("preserves an explicitly blocked image message and edits it only after the original unstarted run is cancelled", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const original: StoredExecution = {
    id: "image-blocked",
    agentId: "a",
    conversationId: "c",
    input: "保留正文",
    attempts: 0,
    status: "configuration-blocked",
    configurationConflict: "unsupported-images",
    images: [{ kind: "workspace", path: "relative.png" }],
  };
  const f = makeBridge({ ...emptySnapshot(), agents: [agent], conversations: [conversation], executions: [original] });
  f.bridge.agentEngineConfiguration.mockResolvedValue({ agentId: "a", configurationId: "profile" });
  const stopped = deferred<StoredExecution>();
  f.bridge.cancelExecution.mockReturnValue(stopped.promise);
  render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "项目讨论" }));
  expect(screen.getByRole("button", { name: "修正后继续原消息" })).toBeEnabled();
  const composer = await screen.findByRole("textbox", { name: "消息" });
  fireEvent.click(screen.getByRole("button", { name: "取回图片消息以编辑" }));
  await waitFor(() => expect(f.bridge.cancelExecution).toHaveBeenCalledWith(original.id));
  expect(composerText(composer)).toBe("");
  expect(f.bridge.sendMessage).not.toHaveBeenCalled();
  await act(async () => stopped.resolve({ ...original, status: "cancelled" }));
  await waitFor(() => expect(composerText(composer)).toBe("保留正文"));
  fireEvent.click(screen.getByRole("button", { name: "改发路径" }));
  expect(screen.getByRole("button", { name: "移除路径引用 /tmp/work/relative.png" })).toBeVisible();
  expect(f.bridge.sendMessage).not.toHaveBeenCalled();
});

it("shows the Agent's shared-knowledge decision in the original conversation and submits a real scoped choice", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const snapshot = emptySnapshot();
  snapshot.agents = [agent];
  snapshot.conversations = [conversation];
  snapshot.executions = [
    {
      id: "e",
      conversationId: "c",
      agentId: "a",
      input: "整理项目文档",
      status: "completed",
      attempts: 1,
    },
  ];
  snapshot.pending = [
    {
      executionId: "e",
      conversationId: "c",
      requestId: "knowledge-proposal-fixture",
      method: "knowledge.shared-update",
      state: "pending",
      kind: "input",
      attempt: 1,
      nativeTurnId: "turn",
      params: {
        toolName: "知识库共享原文修改",
        path: "共享.md",
        reason: "项目专用文档拟保存至 专用.md。",
        questions: [
          {
            id: "choice",
            question: "请选择这次知识库更新的范围",
            options: ["修改共享原文", "另建项目专用文档", "拒绝修改"].map((label) => ({ label })),
          },
        ],
      },
    },
  ];
  const { bridge } = makeBridge(snapshot);
  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: conversation.title }));
  const selection = await screen.findByLabelText("请选择这次知识库更新的范围");
  expect(screen.getByText("操作对象 · 共享.md")).toBeVisible();
  expect(within(selection).getAllByRole("option")).toHaveLength(4);
  fireEvent.change(selection, { target: { value: "另建项目专用文档" } });
  fireEvent.click(screen.getByRole("button", { name: "提交回答" }));
  await waitFor(() =>
    expect(bridge.respond).toHaveBeenCalledWith({
      executionId: "e",
      requestId: "knowledge-proposal-fixture",
      attempt: 1,
      nativeTurnId: "turn",
      answers: { choice: ["另建项目专用文档"] },
    }),
  );
});
