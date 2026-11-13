import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  const { bridge } = makeBridge(snapshot);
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
  return {
    bridge,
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
      client={f.client}
      snapshot={f.snapshot}
      requestedAgent="a"
      ready
      onSource={() => {}}
      onAuthorizations={() => {}}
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
it("waits for confirmed hidden before opening authorization or a replacement agent picker", async () => {
  const f = fixture(),
    onAuthorizations = vi.fn();
  render(
    <BrowserPage
      client={f.client}
      snapshot={f.snapshot}
      requestedAgent="a"
      ready
      onSource={() => {}}
      onAuthorizations={onAuthorizations}
    />,
  );
  await waitFor(() => expect(f.client.getSnapshot().visible).toBe(true));
  const pending = deferred<void>();
  f.bridge.cancelBrowserPanel.mockReturnValueOnce(pending.promise);
  fireEvent.click(screen.getByRole("button", { name: "授权管理" }));
  expect(onAuthorizations).not.toHaveBeenCalled();
  pending.resolve();
  await waitFor(() => expect(onAuthorizations).toHaveBeenCalledOnce());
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
      client={f.client}
      snapshot={f.snapshot}
      requestedAgent="a"
      ready
      onSource={() => {}}
      onAuthorizations={() => {}}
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
    within(screen.getByRole("complementary", { name: "工作区导航" })).getByRole("button", { name: "资源库" }),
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
      canChangeDirectory={false}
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
      client={f.client}
      snapshot={f.snapshot}
      requestedAgent="a"
      ready
      onSource={() => {}}
      onAuthorizations={() => {}}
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
    onSource: () => {},
    onAuthorizations: () => {},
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
      client={f.client}
      snapshot={f.snapshot}
      requestedAgent="a"
      ready
      onSource={() => {}}
      onAuthorizations={() => {}}
    />,
  );
  const button = await screen.findByRole("button", { name: "已人工核对，解除限制" });
  expect(button).toBeDisabled();
  expect(screen.getByRole("button", { name: "接管网页" })).toBeDisabled();
  expect(f.bridge.confirmBrowserReview).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox", { name: "我已人工核对这些操作记录" }));
  expect(button).not.toBeDisabled();
  expect(f.bridge.confirmBrowserReview).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(f.bridge.confirmBrowserReview).toHaveBeenCalledOnce());
  expect(f.bridge.confirmBrowserReview).toHaveBeenCalledWith(
    expect.objectContaining({ agentId: "a", fingerprint: "a".repeat(64) }),
  );
});
