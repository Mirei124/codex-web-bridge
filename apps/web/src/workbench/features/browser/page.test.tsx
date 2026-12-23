import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { BrowserSnapshot } from "@cwb/runtime-core";
import { BrowserClient } from "./client";
import { BrowserPage } from "./page";
import { deferred, emptySnapshot, makeBridge } from "../../test-bridge";
import { Workbench } from "../../Workbench";
import { ConversationView } from "../conversation";
afterEach(cleanup);
function fixture() {
  const snapshot = {
    ...emptySnapshot(),
    agents: [{ id: "a", name: "网页助理", engine: "codex" }],
    conversations: [{ id: "c", agentId: "a", cwd: "/tmp", title: "原任务会话" }],
  };
  const { bridge, states } = makeBridge(snapshot);
  bridge.state.mockResolvedValue({
    status: "ready",
    instanceId: "test-runtime",
    ownership: "attached",
    browserControl: "native",
  });
  let page: BrowserSnapshot = {
    available: true,
    state: {
      agentId: "a",
      revision: 2,
      phase: "human",
      takeoverId: "takeover",
      owner: { leaseId: "lease", executionId: "execution", conversationId: "c", attempt: 1 },
    },
  };
  bridge.browserPages.mockImplementation(async () => [page]);
  bridge.browserPage.mockImplementation(async () => page);
  bridge.browserPageMetadata.mockImplementation(async (agentId) => ({
    agentId,
    hasPage: true,
    title: "Fixture",
    url: "https://example.com/old",
    canGoBack: true,
    canGoForward: false,
  }));
  bridge.selectBrowserPanel.mockImplementation(async (input) => ({ ...input, ticket: crypto.randomUUID() }));
  bridge.cancelBrowserPanel.mockResolvedValue();
  bridge.layoutBrowserPanel.mockResolvedValue(true);
  const client = new BrowserClient(bridge);
  client.setChromeGeneration(1);
  return {
    bridge,
    states,
    client,
    snapshot,
    setPage: (value: BrowserSnapshot) => {
      page = value;
    },
    page: () => page,
  };
}
it("protects address drafts and IME while binding submitted URL to its original human takeover", async () => {
  const f = fixture();
  render(
    <BrowserPage
      nativeControl
      client={f.client}
      snapshot={f.snapshot}
      requestedAgent="a"
      ready
      onSource={() => {}}
      onPending={() => {}}
    />,
  );
  const input = screen.getByLabelText("网页地址");
  await waitFor(() => expect(input).toHaveValue("https://example.com/old"));
  await waitFor(() => expect(screen.getByRole("button", { name: "前往" })).not.toBeDisabled());
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "https://example.com/草稿" } });
  f.bridge.browserPageMetadata.mockResolvedValue({
    agentId: "a",
    hasPage: true,
    title: "Changed",
    url: "https://example.com/external",
    canGoBack: true,
    canGoForward: false,
  });
  await f.client.refresh("a");
  expect(input).toHaveValue("https://example.com/草稿");
  fireEvent.compositionStart(input);
  fireEvent.submit(input.closest("form")!);
  expect(f.bridge.navigateBrowserPanel).not.toHaveBeenCalled();
  fireEvent.compositionEnd(input);
  f.setPage({ ...f.page(), state: { ...f.page().state, revision: 3, takeoverId: "new-takeover" } });
  await f.client.refresh("a");
  f.bridge.navigateBrowserPanel.mockRejectedValue(Object.assign(Error("old takeover"), { statusCode: 409 }));
  fireEvent.submit(input.closest("form")!);
  await waitFor(() =>
    expect(f.bridge.navigateBrowserPanel).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedTakeoverId: "takeover",
        expectedRevision: 2,
        navigation: { kind: "url", url: "https://example.com/草稿" },
      }),
    ),
  );
  expect(input).toHaveValue("https://example.com/草稿");
});
it("opens the shared pending center without leaving the native browser route", async () => {
  const f = fixture(),
    onPending = vi.fn();
  render(
    <BrowserPage
      nativeControl
      client={f.client}
      snapshot={f.snapshot}
      requestedAgent="a"
      ready
      onSource={() => {}}
      onPending={onPending}
    />,
  );
  await waitFor(() => expect(f.client.getSnapshot().visible).toBe(true));
  const cancelCount = f.bridge.cancelBrowserPanel.mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "查看待处理" }));
  expect(onPending).toHaveBeenCalledOnce();
  expect(f.bridge.cancelBrowserPanel).toHaveBeenCalledTimes(cancelCount);
});
it("guides to creating an Agent when native browsing has no available Agent", () => {
  const f = fixture();
  render(
    <BrowserPage nativeControl client={f.client} snapshot={{ ...f.snapshot, agents: [] }} ready onSource={() => {}} />,
  );
  expect(screen.getByRole("heading", { name: "选择一个 Agent" })).toBeVisible();
  expect(screen.getByText("先创建 Agent，再在会话中使用网页工具。")).toBeVisible();
  expect(screen.queryByRole("button", { name: "手动浏览" })).not.toBeInTheDocument();
  expect(f.bridge.selectBrowserPanel).not.toHaveBeenCalled();
});

it("shows empty existing-page state and permits confirmed stopped takeover completion", async () => {
  const f = fixture();
  f.setPage({
    ...f.page(),
    state: { ...f.page().state, phase: "fenced", stopProof: { hostInstanceId: "h", runtimeInstanceId: "r" } },
  });
  f.bridge.browserPageMetadata.mockResolvedValue({
    agentId: "a",
    hasPage: false,
    title: "",
    url: "",
    canGoBack: false,
    canGoForward: false,
  });
  render(
    <BrowserPage
      nativeControl
      client={f.client}
      snapshot={f.snapshot}
      requestedAgent="a"
      ready
      onSource={() => {}}
      onPending={() => {}}
    />,
  );
  await waitFor(() => expect(screen.getByRole("button", { name: "完成接管" })).not.toBeDisabled());
  expect(screen.getByText("还没有网页")).toBeInTheDocument();
  expect(f.bridge.selectBrowserPanel).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: /创建网页|新建网页/ })).not.toBeInTheDocument();
});
it("keeps the browser mounted until Workbench navigation has a hide ACK, and routes back to its actual private source", async () => {
  const f = fixture();
  render(<Workbench bridge={f.bridge} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "浏览器" })).toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "浏览器" }));
  await waitFor(() => expect(f.bridge.layoutBrowserPanel).toHaveBeenCalled());
  const hide = deferred<void>();
  f.bridge.cancelBrowserPanel.mockReturnValueOnce(hide.promise);
  fireEvent.click(
    within(screen.getByRole("navigation", { name: "工作台功能" })).getByRole("button", { name: "资源库" }),
  );
  expect(screen.getByRole("region", { name: "本机浏览器" })).toBeInTheDocument();
  hide.resolve();
  await waitFor(() => expect(screen.queryByRole("region", { name: "本机浏览器" })).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "浏览器" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "回原任务" })).not.toBeDisabled());
  fireEvent.click(screen.getByRole("button", { name: "回原任务" }));
  await waitFor(() => expect(screen.getByLabelText("消息")).toBeInTheDocument());
  expect(screen.queryByRole("region", { name: "本机浏览器" })).not.toBeInTheDocument();
});

it("renders a continuation as a system notice without exposing its engine input JSON", () => {
  const f = fixture(),
    input = JSON.stringify({ type: "browser-continuation", takeoverId: "private-internal-id" });
  render(
    <ConversationView
      bridge={f.bridge}
      agent={f.snapshot.agents[0]!}
      conversation={f.snapshot.conversations[0]!}
      executions={[
        {
          id: "next",
          agentId: "a",
          conversationId: "c",
          status: "running",
          attempts: 1,
          input,
          origin: {
            kind: "browser-continuation",
            intentId: "intent",
            takeoverId: "private-internal-id",
            sourceExecutionId: "source",
            sourceAttempt: 1,
          },
        },
      ]}
      canSend={false}
      canStartInOtherDirectory={false}
      agentBlocked={false}
    />,
  );
  expect(screen.getByText("系统通知")).toBeInTheDocument();
  expect(screen.getByText("人工接管已完成，继续原任务")).toBeInTheDocument();
  expect(screen.queryByText(input)).not.toBeInTheDocument();
});

it("labels an existing idle page as idle and hides a previous source's cancelled continuation", async () => {
  const f = fixture();
  f.setPage({
    ...f.page(),
    state: { ...f.page().state, phase: "idle", owner: { ...f.page().state.owner!, executionId: "new-source" } },
    continuation: {
      owner: { executionId: "old-source" },
      executionId: "old-next",
      state: "suppressed-cancelled",
    } as any,
  });
  render(
    <BrowserPage
      nativeControl
      client={f.client}
      snapshot={f.snapshot}
      requestedAgent="a"
      ready
      onSource={() => {}}
      onPending={() => {}}
    />,
  );
  await waitFor(() => expect(screen.getByText("空闲")).toBeInTheDocument());
  expect(screen.queryByText("原任务已取消，不再发送继续消息。")).not.toBeInTheDocument();
});

it("restores a cached real URL when the same Agent browser is remounted from another page", async () => {
  const f = fixture();
  const props = {
    client: f.client,
    snapshot: f.snapshot,
    requestedAgent: "a",
    ready: true,
    nativeControl: true,
    onSource: () => {},
    onPending: () => {},
  };
  const first = render(<BrowserPage {...props} />);
  await waitFor(() => expect(screen.getByLabelText("网页地址")).toHaveValue("https://example.com/old"));
  first.unmount();
  await waitFor(() => expect(f.client.hasPanel).toBe(false));
  render(<BrowserPage {...props} />);
  await waitFor(() => expect(screen.getByLabelText("网页地址")).toHaveValue("https://example.com/old"));
});

it("requires explicit checkbox and submission for closed-page review and never confirms from polling", async () => {
  const f = fixture();
  f.setPage({
    available: false,
    state: { agentId: "a", revision: 4, phase: "fenced", owner: f.page().state.owner },
    review: {
      fingerprint: "a".repeat(64),
      canAcknowledge: true,
      records: [{ requestId: "unknown", executionId: "execution", attempt: 1, kind: "click", state: "unknown" }],
    },
  });
  f.bridge.confirmBrowserReview.mockImplementation(async (input) => ({ ...input, state: "applied" }));
  render(
    <BrowserPage
      nativeControl
      client={f.client}
      snapshot={f.snapshot}
      requestedAgent="a"
      ready
      onSource={() => {}}
      onPending={() => {}}
    />,
  );
  const button = await screen.findByRole("button", { name: "已人工核对，解除限制" });
  expect(button).toBeDisabled();
  expect(screen.getByRole("button", { name: "接管网页" })).toBeDisabled();
  expect(f.bridge.confirmBrowserReview).not.toHaveBeenCalled();
  expect(screen.getByRole("checkbox", { name: "我已人工核对这些操作记录" })).toHaveAttribute("data-slot", "checkbox");
  fireEvent.click(screen.getByRole("checkbox", { name: "我已人工核对这些操作记录" }));
  expect(button).not.toBeDisabled();
  expect(f.bridge.confirmBrowserReview).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(f.bridge.confirmBrowserReview).toHaveBeenCalledOnce());
  expect(f.bridge.confirmBrowserReview).toHaveBeenCalledWith(
    expect.objectContaining({ agentId: "a", fingerprint: "a".repeat(64) }),
  );
});

it("shows readonly browser status and pending records without metadata, native presentation or manual calls", async () => {
  const f = fixture(),
    onSource = vi.fn();
  f.setPage({
    available: false,
    state: { agentId: "a", revision: 4, phase: "fenced", owner: f.page().state.owner },
    review: {
      fingerprint: "a".repeat(64),
      canAcknowledge: true,
      records: [{ requestId: "unknown", executionId: "execution", attempt: 1, kind: "click", state: "unknown" }],
    },
  });
  const view = render(
    <BrowserPage
      nativeControl={false}
      client={f.client}
      snapshot={f.snapshot}
      ready
      requestedAgent="a"
      onSource={onSource}
      onPending={() => {}}
    />,
  );
  await screen.findByText("click · unknown · unknown");
  expect(screen.getByText("只读状态")).toBeInTheDocument();
  expect(screen.queryByLabelText("网页地址")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "接管网页" })).not.toBeInTheDocument();
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "刷新状态" }));
  fireEvent.click(screen.getByRole("button", { name: "回原任务" }));
  expect(onSource).toHaveBeenCalledWith("c");
  view.unmount();
  for (const key of [
    "browserPageMetadata",
    "selectBrowserPanel",
    "layoutBrowserPanel",
    "cancelBrowserPanel",
    "hideBrowserPanel",
    "navigateBrowserPanel",
    "takeOverBrowser",
    "finishBrowser",
    "confirmBrowserReview",
    "reconcileBrowser",
  ] as const)
    expect(f.bridge[key]).not.toHaveBeenCalled();
});

it("hides the old native panel when control is lost and switches to status without opening another panel", async () => {
  const f = fixture();
  const props = {
    client: f.client,
    snapshot: f.snapshot,
    ready: true,
    requestedAgent: "a",
    onSource: () => {},
    onPending: () => {},
  };
  const view = render(<BrowserPage {...props} nativeControl />);
  await waitFor(() => expect(f.client.getSnapshot().visible).toBe(true));
  const selected = f.bridge.selectBrowserPanel.mock.calls.length;
  view.rerender(<BrowserPage {...props} nativeControl={false} />);
  await waitFor(() => expect(f.client.hasPanel).toBe(false));
  expect(screen.getByText("只读状态")).toBeInTheDocument();
  expect(f.bridge.selectBrowserPanel).toHaveBeenCalledTimes(selected);
  expect(f.bridge.cancelBrowserPanel).toHaveBeenCalled();
});

it("allows Workbench navigation after native authority is revoked and original presentation has hidden", async () => {
  const f = fixture();
  render(<Workbench bridge={f.bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "浏览器" }));
  await waitFor(() => expect(f.bridge.layoutBrowserPanel).toHaveBeenCalled());
  act(() => {
    for (const listener of f.states) listener({ status: "ready", browserControl: "readonly" });
  });
  await screen.findByText("只读状态");
  await waitFor(() => expect(f.bridge.cancelBrowserPanel).toHaveBeenCalled());
  fireEvent.click(
    within(screen.getByRole("navigation", { name: "工作台功能" })).getByRole("button", { name: "资源库" }),
  );
  await waitFor(() => expect(screen.queryByRole("region", { name: "浏览器状态" })).not.toBeInTheDocument());
  expect(screen.queryByText("原网页尚未确认隐藏，暂时不能切换页面。")).not.toBeInTheDocument();
});

it("opens readonly browser status through the actual attached Workbench sidebar", async () => {
  const f = fixture();
  f.bridge.state.mockResolvedValue({ status: "ready", ownership: "attached", browserControl: "readonly" });
  render(<Workbench bridge={f.bridge} />);
  const navigation = within(screen.getByRole("navigation", { name: "工作台功能" }));
  const button = await navigation.findByRole("button", { name: "浏览器" });
  await waitFor(() => expect(button).not.toBeDisabled());
  fireEvent.click(button);
  await screen.findByRole("region", { name: "浏览器状态" });
  expect(screen.getByText("只读状态")).toBeInTheDocument();
  await waitFor(() => expect(f.bridge.browserPages).toHaveBeenCalled());
  expect(f.bridge.browserPageMetadata).not.toHaveBeenCalled();
  expect(f.bridge.selectBrowserPanel).not.toHaveBeenCalled();
  expect(f.bridge.takeOverBrowser).not.toHaveBeenCalled();
});

it("discovers background tabs and permits explicit tab actions only during human takeover", async () => {
  const f = fixture();
  f.bridge.browserPageMetadata.mockResolvedValue({
    agentId: "a",
    hasPage: true,
    title: "Main",
    url: "https://example.com",
    canGoBack: false,
    canGoForward: false,
    nativeState: "human",
    tabs: [
      { id: "main", selected: true, title: "Main", url: "https://example.com" },
      { id: "popup", selected: false, title: "Login <script>", url: "https://example.com/login" },
    ],
  });
  f.bridge.navigateBrowserPanel.mockImplementation(async (input) => ({ id: input.id, outcome: "applied" }));
  render(
    <BrowserPage
      nativeControl
      client={f.client}
      snapshot={f.snapshot}
      requestedAgent="a"
      ready
      onSource={() => {}}
      onPending={() => {}}
    />,
  );
  const popup = await screen.findByRole("button", { name: "Login <script>" });
  await waitFor(() => expect(popup).not.toBeDisabled());
  expect(popup).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("region", { name: "网页标签列表" })).toContainElement(popup);
  expect(screen.getByRole("region", { name: "网页标签列表" })).not.toContainElement(
    screen.getByRole("button", { name: "新建标签" }),
  );
  expect(screen.getByRole("button", { name: "关闭标签：Login <script>" })).toHaveAttribute(
    "title",
    "关闭标签：Login <script>",
  );
  fireEvent.click(popup);
  await waitFor(() =>
    expect(f.bridge.navigateBrowserPanel).toHaveBeenCalledWith(
      expect.objectContaining({
        navigation: { kind: "tabs_select", tabId: "popup" },
        expectedTakeoverId: "takeover",
        expectedRevision: 2,
      }),
    ),
  );
  await waitFor(() => expect(screen.getByRole("button", { name: "新建标签" })).not.toBeDisabled());
  fireEvent.click(screen.getByRole("button", { name: "新建标签" }));
  await waitFor(() =>
    expect(f.bridge.navigateBrowserPanel).toHaveBeenCalledWith(
      expect.objectContaining({ navigation: { kind: "tabs_create" } }),
    ),
  );
  f.setPage({ ...f.page(), state: { ...f.page().state, phase: "leased", revision: 3 } });
  await act(() => f.client.refresh("a"));
  expect(popup).toBeDisabled();
  expect(screen.getByRole("button", { name: "关闭标签：Login <script>" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "新建标签" })).toBeDisabled();
});

it("offers idle manual browsing and an accurate independent end action without a task notification promise", async () => {
  const f = fixture();
  f.setPage({ available: true, state: { agentId: "a", revision: 0, phase: "idle" } });
  f.bridge.controlBrowserHumanSession.mockImplementation(async (input) => {
    const session = {
      id: input.sessionId,
      agentId: "a",
      revision: 2,
      browserRevision: 0,
      phase: input.action === "open" ? ("human" as const) : ("closed" as const),
      request: {
        id: input.sessionId,
        sessionId: input.sessionId,
        agentId: "a",
        kind: "open" as const,
        expectedRevision: 0,
        hostInstanceId: "host",
        runtimeInstanceId: "runtime",
      },
    };
    f.setPage({
      ...f.page(),
      humanSession: session.phase === "closed" ? undefined : session,
      humanReturnTarget: session.phase === "closed" ? undefined : { conversationId: "origin", label: "原会话" },
    });
    return session;
  });
  render(
    <BrowserPage
      nativeControl
      client={f.client}
      snapshot={f.snapshot}
      requestedAgent="a"
      ready
      onSource={() => {}}
      onPending={() => {}}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "手动浏览" }));
  await waitFor(() => expect(screen.getByText("手动浏览中")).toBeInTheDocument());
  expect(screen.getByText("可直接操作网页；结束手动浏览后释放浏览器。")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "完成接管" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "添加归还备注" }));
  const note = screen.getByRole("textbox", { name: /归还备注/ });
  fireEvent.change(note, { target: { value: "页面检查完成" } });
  f.setPage({ ...f.page(), humanReturnTarget: { conversationId: "recent", label: "新会话" } });
  await f.client.refresh("a");
  fireEvent.click(screen.getByRole("button", { name: "交给 Agent" }));
  expect(screen.getByRole("button", { name: "原目标 · 原会话" })).toBeVisible();
  expect(screen.getByRole("button", { name: "新目标 · 新会话" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "返回" }));
  expect(note).toHaveValue("页面检查完成");
  expect(f.bridge.controlBrowserHumanSession).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "交给 Agent" }));
  fireEvent.click(screen.getByRole("button", { name: "原目标 · 原会话" }));
  await waitFor(() =>
    expect(f.bridge.controlBrowserHumanSession).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: "close",
        handoff: true,
        targetConversationId: "origin",
        previousTarget: true,
        details: { note: "页面检查完成" },
      }),
    ),
  );
  await waitFor(() => expect(screen.getByRole("button", { name: "手动浏览" })).toBeEnabled());
  expect(f.bridge.finishBrowser).not.toHaveBeenCalled();
});

it("shows independent manual state to readonly clients without native/manual actions", async () => {
  const f = fixture();
  f.setPage({
    available: true,
    state: { agentId: "a", revision: 0, phase: "idle" },
    humanSession: {
      id: "manual",
      agentId: "a",
      revision: 2,
      browserRevision: 0,
      phase: "human",
      request: {
        id: "manual",
        sessionId: "manual",
        agentId: "a",
        kind: "open",
        expectedRevision: 0,
        hostInstanceId: "host",
        runtimeInstanceId: "runtime",
      },
    },
  });
  render(
    <BrowserPage
      nativeControl={false}
      client={f.client}
      snapshot={f.snapshot}
      requestedAgent="a"
      ready
      onSource={() => {}}
      onPending={() => {}}
    />,
  );
  expect(await screen.findByText("手动浏览中")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "结束手动浏览" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "交给 Agent" })).not.toBeInTheDocument();
  expect(f.bridge.controlBrowserHumanSession).not.toHaveBeenCalled();
  expect(f.bridge.browserPageMetadata).not.toHaveBeenCalled();
});

it("keeps the original hash and history cursor when Back cannot confirm browser leave, then retries Back", async () => {
  const f = fixture();
  render(<Workbench bridge={f.bridge} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "浏览器" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "浏览器" }));
  await waitFor(() => expect(f.bridge.layoutBrowserPanel).toHaveBeenCalled());
  const hash = window.location.hash,
    index = window.history.state.cwbWorkbenchIndex;
  f.bridge.cancelBrowserPanel.mockRejectedValueOnce(Error("hide failed"));
  window.history.back();
  await screen.findByText("原网页尚未确认隐藏，暂时保留此页。请再次选择目标页面以重试。");
  expect(window.location.hash).toBe(hash);
  expect(window.history.state.cwbWorkbenchIndex).toBe(index);
  expect(screen.getByRole("region", { name: "本机浏览器" })).toBeInTheDocument();
  window.history.back();
  await waitFor(() => expect(screen.queryByRole("region", { name: "本机浏览器" })).not.toBeInTheDocument());
  expect(window.location.hash).toBe("#/welcome");
  window.history.forward();
  await screen.findByRole("region", { name: "本机浏览器" });
  expect(window.location.hash).toBe(hash);
});
