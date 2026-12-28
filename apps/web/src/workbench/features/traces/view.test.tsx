import { composerText, replaceComposerText } from "../../test-composer";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ConversationTraceQuery, TracePage, RuntimeTraceItem } from "@cwb/runtime-core";
import { Workbench } from "../../Workbench";
import { deferred, emptySnapshot, makeBridge, makeDevicesClient } from "../../test-bridge";
import { ConversationView } from "../conversation";
import { RemoteWorkspace } from "../devices/workspace";
import { copyMessage, MessageActions } from "./message-actions";
const agent = { id: "a", engine: "codex", name: "轨迹助理" },
  conversation = { id: "c", agentId: "a", cwd: "/workspace", title: "轨迹会话" },
  execution = {
    id: "e",
    conversationId: "c",
    agentId: "a",
    input: "用户原文",
    output: "助手原文",
    status: "completed" as const,
    attempts: 1,
    resolvedReasoningEffort: "high",
  };
const base = {
  conversationId: "c",
  agentId: "a",
  executionId: "e",
  attempt: 1,
  nativeThreadId: "thread",
  nativeTurnId: "turn",
  revision: 1,
  state: "completed" as const,
  firstObservedAt: "2026-11-17T00:00:00.000Z",
  observedAt: "2026-11-17T00:00:00.100Z",
  truncatedFields: [],
};
const items: RuntimeTraceItem[] = [
  { ...base, itemId: "reason", kind: "reasoning", text: "公开推理内容" },
  {
    ...base,
    itemId: "tool",
    kind: "tool",
    toolKind: "command",
    name: "Command",
    input: "printf hello",
    output: "hello",
    timing: {
      source: "observed",
      startedAt: "2026-11-17T00:00:00.000Z",
      finishedAt: "2026-11-17T00:00:00.100Z",
      durationMs: 100,
    },
  },
];
function page(query: ConversationTraceQuery): TracePage {
  return {
    conversationId: query.conversationId,
    items: (query.after ?? 0) < 2 ? items.map((item, index) => ({ sequence: index + 1, item })) : [],
    after: query.after ?? 0,
    sequence: 2,
    snapshotSequence: 2,
    hasMore: false,
    limited: false,
    availability: "recorded",
  };
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (document as unknown as { execCommand?: unknown }).execCommand;
});
it("keeps historical metadata in traces and exposes keyboard-operable tabs from the actual conversation entry", async () => {
  const snapshot = emptySnapshot();
  snapshot.agents = [agent];
  snapshot.conversations = [conversation];
  snapshot.executions = [execution];
  const { bridge } = makeBridge(snapshot);
  bridge.conversationTraces.mockImplementation(async (query) => page(query));
  render(<Workbench bridge={bridge} />);
  fireEvent.mouseDown(await screen.findByRole("tab", { name: "Agent" }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole("button", { name: /轨迹助理/ }));
  fireEvent.mouseDown(screen.getByRole("tab", { name: "对话" }), { button: 0, ctrlKey: false });
  fireEvent.click(screen.getByRole("button", { name: "轨迹会话" }));
  await waitFor(() =>
    expect(bridge.conversationTraces).toHaveBeenCalledWith(expect.objectContaining({ conversationId: "c" })),
  );
  expect(screen.queryByText("推理等级：high")).not.toBeInTheDocument();
  expect(screen.queryByText("推理与工具 · 2 项")).not.toBeInTheDocument();
  const draft = screen.getByRole("textbox", { name: "消息" });
  replaceComposerText(draft, "切换轨迹保留的草稿");
  expect(screen.getByText("1 项工具操作")).toBeVisible();
  const messages = within(screen.getByRole("tablist", { name: "会话视图" })).getByRole("tab", { name: "对话" });
  expect(messages).toHaveAttribute(
    "aria-controls",
    document.getElementById(messages.getAttribute("aria-controls")!)!.id,
  );
  expect(document.getElementById(messages.getAttribute("aria-controls")!)!).toHaveAttribute(
    "aria-labelledby",
    messages.id,
  );
  const inactiveTrace = screen.getByRole("tab", { name: "轨迹" });
  expect(inactiveTrace.ownerDocument.getElementById(inactiveTrace.getAttribute("aria-controls")!)).not.toBeVisible();
  messages.focus();
  fireEvent.keyDown(messages, { key: "ArrowRight" });
  await waitFor(() => expect(screen.getByRole("tab", { name: "轨迹" })).toHaveFocus());
  expect(screen.getByRole("tab", { name: "轨迹" })).toHaveAttribute("aria-selected", "true");
  const tracesTab = screen.getByRole("tab", { name: "轨迹" });
  expect(tracesTab).toHaveAttribute("aria-controls", screen.getByRole("tabpanel", { name: "轨迹" }).id);
  expect(screen.getByRole("heading", { name: "调用轨迹" })).toBeInTheDocument();
  expect(draft).not.toBeVisible();
  const waterfall = within(screen.getByRole("region", { name: "公开事件时间线" }));
  const userEvent = waterfall.getByRole("button", { name: "第 1 轮 用户输入" });
  const commandEvent = waterfall.getByRole("button", { name: "第 1 轮 Command" });
  const outputEvent = waterfall.getByRole("button", { name: "第 1 轮 助手回复" });
  expect(userEvent.compareDocumentPosition(commandEvent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(commandEvent.compareDocumentPosition(outputEvent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(outputEvent).getByTitle("时间未记录")).toHaveTextContent("—");
  fireEvent.click(waterfall.getByRole("button", { name: "定位第 1 轮 Command" }));
  expect(commandEvent).toHaveFocus();
  expect(
    within(waterfall.getByRole("complementary", { name: "本轮调用详情" })).getByText("printf hello"),
  ).toBeInTheDocument();
  fireEvent.click(waterfall.getByRole("button", { name: "关闭详情" }));
  const round = screen.getByRole("button", { name: "第 1 轮 用户输入" });
  expect(round).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(round);
  expect(screen.getByText("推理等级：high")).toBeInTheDocument();
  expect(screen.getByText("公开推理内容")).toBeInTheDocument();
  expect(screen.getByText(/已记录观察区间（非主回合总耗时）/)).toBeInTheDocument();
  expect(screen.getByText("主回合计时见本轮引擎信息")).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("tab", { name: "轨迹" }), { key: "Home" });
  await waitFor(() =>
    expect(within(screen.getByRole("tablist", { name: "会话视图" })).getByRole("tab", { name: "对话" })).toHaveFocus(),
  );
  expect(draft).toBeVisible();
  expect(composerText(draft)).toBe("切换轨迹保留的草稿");
});
it("names the original pending message, navigation archive, and expanded trace separately", async () => {
  const snapshot = emptySnapshot();
  snapshot.agents = [agent];
  snapshot.conversations = [conversation];
  snapshot.executions = [execution];
  const { bridge } = makeBridge(snapshot);
  bridge.conversationTraces.mockImplementation(async (query) => page(query));
  bridge.agentEngineConfiguration.mockResolvedValue({ agentId: "a", configurationId: "profile" });
  bridge.sendMessage.mockRejectedValueOnce(Error("controlled lost acknowledgement"));
  render(<Workbench bridge={bridge} />);
  fireEvent.mouseDown(await screen.findByRole("tab", { name: "Agent" }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole("button", { name: /轨迹助理/ }));
  fireEvent.mouseDown(
    within(screen.getByRole("tablist", { name: "会话导航分类" })).getByRole("tab", { name: "对话" }),
    { button: 0, ctrlKey: false },
  );
  fireEvent.click(screen.getByRole("button", { name: "轨迹会话" }));
  const message = await screen.findByLabelText("消息");
  await waitFor(() => expect(message).toHaveAttribute("contenteditable", "true"));
  replaceComposerText(message, "保留原消息");
  fireEvent.submit(message.closest("form")!);
  const pane = await screen.findByRole("region", { name: /会话 · 原消息待核对/ });
  const summary = await screen.findByText(/消息提交记录 · 1/);
  fireEvent.click(summary);
  const archive = await screen.findByRole("region", { name: /消息提交记录 · 原消息待核对/ });
  fireEvent.mouseDown(screen.getByRole("tab", { name: "轨迹" }), { button: 0, ctrlKey: false });
  const trace = await screen.findByRole("region", { name: "调用轨迹 · 轨迹会话 · c" });
  fireEvent.click(screen.getByRole("button", { name: "第 1 轮 用户输入" }));
  expect(trace).toHaveTextContent("公开推理内容");
  expect(pane).toHaveTextContent("保留原消息");
  expect(archive).toHaveTextContent("保留原消息");
  expect(bridge.sendMessage).toHaveBeenCalledOnce();
});

it("quotes original text into the existing draft without sending and reports clipboard rejection visibly", async () => {
  const { bridge } = makeBridge();
  const writeText = vi.fn(async () => {
    throw Error("denied");
  });
  vi.stubGlobal(
    "navigator",
    new Proxy(navigator, {
      get: (target, key) => (key === "clipboard" ? { writeText } : Reflect.get(target, key, target)),
    }),
  );
  render(
    <ConversationView
      bridge={bridge}
      agent={agent}
      conversation={conversation}
      executions={[execution]}
      canSend
      canStartInOtherDirectory={false}
      agentBlocked={false}
    />,
  );
  replaceComposerText(screen.getByLabelText("消息"), "已有草稿");
  fireEvent.contextMenu(screen.getByLabelText("第1轮助手消息", { selector: "[data-message-body]" }));
  expect(await screen.findByRole("menuitem", { name: /复制/ })).toHaveClass(
    "data-[highlighted]:bg-accent",
    "data-[highlighted]:text-accent-foreground",
  );
  fireEvent.click(await screen.findByRole("menuitem", { name: "引用第1轮助手消息" }));
  expect(composerText(screen.getByLabelText("消息"))).toBe("已有草稿\n\n> 助手原文\n\n");
  expect(screen.getByLabelText("消息")).toHaveFocus();
  expect(bridge.sendMessage).not.toHaveBeenCalled();
  fireEvent.contextMenu(screen.getByLabelText("第1轮用户消息", { selector: "[data-message-body]" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "复制第1轮用户消息" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("用户原文"));
  expect(await screen.findByText(/剪贴板写入被拒绝/)).toBeInTheDocument();
  fireEvent.contextMenu(screen.getByLabelText("第1轮助手消息", { selector: "[data-message-body]" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "定位到轨迹" }));
  expect(screen.getByRole("button", { name: "第 1 轮 助手回复" })).toHaveAttribute("aria-pressed", "true");
  expect(within(screen.getByRole("complementary", { name: "本轮调用详情" })).getByText("助手原文")).toBeInTheDocument();
  fireEvent.mouseDown(within(screen.getByRole("tablist", { name: "会话视图" })).getByRole("tab", { name: "对话" }), {
    button: 0,
    ctrlKey: false,
  });
  expect(composerText(screen.getByLabelText("消息"))).toBe("已有草稿\n\n> 助手原文\n\n");
});
it("supports an explicit HTTP copy fallback and keeps focus, with clear failure when the fallback is unavailable", async () => {
  vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: undefined } }));
  const copy = vi.fn(() => true);
  Object.defineProperty(document, "execCommand", { value: copy, configurable: true });
  const input = document.createElement("button");
  document.body.append(input);
  input.focus();
  try {
    await copyMessage("HTTP original");
    expect(copy).toHaveBeenCalledWith("copy");
    expect(document.activeElement).toBe(input);
    expect(document.querySelector("textarea")).toBeNull();
    copy.mockReturnValue(false);
    await expect(copyMessage("no-copy")).rejects.toThrow("剪贴板不可用");
  } finally {
    input.remove();
  }
});
it("worker conversation entry reads only the captured worker trace source and never primary trace bodies", async () => {
  const { bridge } = makeBridge(),
    snapshot = emptySnapshot();
  snapshot.agents = [agent];
  snapshot.conversations = [conversation];
  snapshot.executions = [execution];
  bridge.remoteConversationTraces.mockImplementation(async (query) => page(query));
  const client = makeDevicesClient(bridge, { hostId: "host", instanceId: "worker" });
  render(
    <RemoteWorkspace
      client={client}
      workspace={{ target: { hostId: "host", instanceId: "worker" }, snapshot, profiles: [], bindings: {} }}
      connected
      connectionGeneration={1}
      writable
      busy={false}
      pollPaused={() => {}}
    />,
  );
  fireEvent.change(screen.getByLabelText("远端 Agent"), { target: { value: "a" } });
  fireEvent.change(screen.getByLabelText("远端会话"), { target: { value: "c" } });
  await waitFor(() =>
    expect(bridge.remoteConversationTraces).toHaveBeenCalledWith(
      expect.objectContaining({ hostId: "host", instanceId: "worker", conversationId: "c" }),
    ),
  );
  fireEvent.mouseDown(screen.getByRole("tab", { name: "轨迹" }), { button: 0, ctrlKey: false });
  expect(screen.getByRole("heading", { name: "调用轨迹" })).toBeInTheDocument();
  expect(bridge.conversationTraces).not.toHaveBeenCalled();
});
it("does not offer message actions for the browser continuation placeholder", () => {
  const { bridge } = makeBridge();
  render(
    <ConversationView
      bridge={bridge}
      agent={agent}
      conversation={conversation}
      executions={[
        {
          ...execution,
          origin: {
            kind: "browser-continuation",
            intentId: "intent",
            takeoverId: "takeover",
            sourceExecutionId: "source",
            sourceAttempt: 1,
          },
        },
      ]}
      canSend
      canStartInOtherDirectory={false}
      agentBlocked={false}
    />,
  );
  expect(screen.queryByRole("button", { name: "引用第1轮用户消息" })).not.toBeInTheDocument();
});

it("uses the dedicated desktop clipboard without attempting browser permission", async () => {
  const native = vi.fn(async () => {});
  await copyMessage("合成文本", document, native);
  expect(native).toHaveBeenCalledExactlyOnceWith("合成文本");
});

it("opens the message menu in the document that owns a moved pane", async () => {
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  const target = iframe.contentDocument!;
  const view = render(
    <MessageActions text="内容" label="独立消息" quote={() => {}}>
      内容
    </MessageActions>,
  );
  target.body.append(view.container);
  try {
    const message = view.container.querySelector<HTMLElement>("[data-message-body]")!;
    act(() => message.focus());
    fireEvent.keyDown(message, { key: "F10", shiftKey: true });
    const item = await within(target.body).findByRole("menuitem", { name: "复制独立消息" });
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
    fireEvent.keyDown(item, { key: "Escape" });
    await waitFor(() => expect(target.activeElement).toBe(message));
  } finally {
    view.unmount();
    iframe.remove();
  }
});

it("waits for the native presentation cover and retires it if the source pane closes", async () => {
  const cover = deferred<() => void>();
  const release = vi.fn();
  const preparePresentation = vi.fn(() => cover.promise);
  const quote = vi.fn();
  const view = render(
    <MessageActions text="test" label="消息" quote={quote} preparePresentation={preparePresentation}>
      test
    </MessageActions>,
  );
  fireEvent.contextMenu(view.container.querySelector("[data-message-body]")!);
  expect(preparePresentation).toHaveBeenCalledOnce();
  expect(screen.queryByRole("menu")).toBeNull();
  view.rerender(
    <MessageActions active={false} text="test" label="消息" quote={quote} preparePresentation={preparePresentation}>
      test
    </MessageActions>,
  );
  await act(async () => cover.resolve(release));
  expect(release).toHaveBeenCalledOnce();
  expect(screen.queryByRole("menu")).toBeNull();
  expect(quote).not.toHaveBeenCalled();
});
