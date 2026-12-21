import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Workbench } from "../Workbench";
import { deferred, emptySnapshot, makeBridge } from "../test-bridge";
import type { RemoteState } from "@cwb/runtime-core";
import type { RuntimeSnapshot } from "@cwb/desktop-contracts";
import { BrowserClient } from "./browser/client";
const snapshot = (): RuntimeSnapshot => ({
  ...emptySnapshot(),
  agents: [
    { id: "a", engine: "codex", name: "研究助理" },
    { id: "b", engine: "codex", name: "开发助理" },
  ],
  conversations: [
    { id: "c", agentId: "a", cwd: "/tmp", title: "研究项目" },
    { id: "d", agentId: "b", cwd: "/tmp", title: "开发项目" },
  ],
  executions: [
    { id: "e", conversationId: "c", agentId: "a", input: "go", status: "running", attempts: 1, nativeTurnId: "turn" },
    {
      id: "other",
      conversationId: "d",
      agentId: "b",
      input: "other",
      status: "unknown",
      attempts: 1,
      nativeTurnId: "old",
    },
  ],
  pending: [
    {
      executionId: "e",
      conversationId: "c",
      requestId: 77,
      attempt: 1,
      nativeTurnId: "turn",
      method: "item/commandExecution/requestApproval",
      params: { command: "printf approved", cwd: "/tmp", availableDecisions: ["accept", "decline"] },
      state: "pending",
    },
    {
      executionId: "e",
      conversationId: "c",
      requestId: "77",
      attempt: 1,
      nativeTurnId: "turn",
      method: "item/tool/requestUserInput",
      params: { questions: [{ id: "q", question: "选择项目方向" }] },
      state: "pending",
    },
    {
      executionId: "other",
      conversationId: "d",
      requestId: 77,
      attempt: 1,
      nativeTurnId: "old",
      method: "item/commandExecution/requestApproval",
      params: { command: "old command" },
      state: "unknown",
    },
  ],
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "#/welcome");
});
const openPending = async (count: number) => {
  fireEvent.click(await screen.findByRole("button", { name: `待处理 ${count} 项` }));
  return within(await screen.findByRole("dialog", { name: "待处理" }));
};

describe("pending work center", () => {
  it("keeps the default centered dialog, and closing returns focus without responding", async () => {
    const { bridge } = makeBridge(snapshot());
    render(<Workbench bridge={bridge} />);
    const trigger = await screen.findByRole("button", { name: "待处理 3 项" });
    const center = await openPending(3);
    const dialog = screen.getByRole("dialog", { name: "待处理" });
    expect(dialog).toHaveClass("fixed");
    expect(dialog).not.toHaveClass("pending-center-trigger");
    expect(center.getByRole("button", { name: /原生审批.*研究助理/ })).toHaveAttribute("data-slot", "item");
    fireEvent.click(center.getByRole("button", { name: "关闭待处理" }));
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(bridge.respond).not.toHaveBeenCalled();
  });

  it("lists without approving, focuses exact typed requests at their source, and converges when another client responds", async () => {
    const { bridge, emit } = makeBridge(snapshot());
    render(<Workbench bridge={bridge} />);
    const list = await openPending(3);
    expect(list.queryByRole("button", { name: "允许本次" })).not.toBeInTheDocument();
    fireEvent.click(list.getByRole("button", { name: /原生提问.*研究助理/ }));
    const answer = await screen.findByLabelText("选择项目方向");
    const questionCard = answer.closest(".request-block")!;
    await waitFor(() => expect(questionCard).toHaveFocus());
    fireEvent.change(answer, { target: { value: "未提交草稿" } });
    const reopened = await openPending(3);
    fireEvent.click(reopened.getByRole("button", { name: /原生审批.*研究助理/ }));
    const approval = await screen.findByRole("button", { name: "允许本次" });
    await waitFor(() => expect(approval.closest(".request-block")).toHaveFocus());
    expect(screen.getByLabelText("选择项目方向")).toHaveValue("未提交草稿");
    expect(within(approval.closest<HTMLElement>(".request-block")!).getByText("Agent · 研究助理")).toBeVisible();
    expect(screen.getByText("printf approved")).toBeVisible();
    expect(screen.queryByRole("button", { name: /永久|本会话|取消调用/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "提交回答" }));
    await waitFor(() =>
      expect(bridge.respond).toHaveBeenCalledExactlyOnceWith({
        executionId: "e",
        requestId: "77",
        attempt: 1,
        nativeTurnId: "turn",
        answers: { q: ["未提交草稿"] },
      }),
    );
    act(() =>
      emit({
        sequence: 1,
        event: { type: "request.resolved", conversationId: "c", executionId: "e", requestId: "77" },
      }),
    );
    expect(screen.queryByLabelText("选择项目方向")).not.toBeInTheDocument();
    const remaining = await openPending(2);
    expect(remaining.queryByRole("button", { name: /原生提问/ })).not.toBeInTheDocument();
    act(() => {
      emit({ sequence: 2, event: { type: "request.resolved", conversationId: "c", executionId: "e", requestId: 77 } });
      emit({
        sequence: 3,
        event: { type: "request.resolved", conversationId: "d", executionId: "other", requestId: 77 },
      });
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "待处理" })).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /待处理.*项/ })).not.toBeInTheDocument();
  });

  it("canonicalizes the retired authorization link and retains source-only read reconciliation", async () => {
    window.history.replaceState(null, "", "#/authorizations?agentId=a");
    const { bridge } = makeBridge(snapshot());
    render(<Workbench bridge={bridge} />);
    const list = await openPending(3);
    expect(window.location.hash).toBe("#/welcome");
    fireEvent.click(list.getByRole("button", { name: /原生审批.*开发助理.*待核对/ }));
    await waitFor(() => expect(screen.getByText("请求需要重新核对")).toBeVisible());
    fireEvent.click(screen.getByRole("button", { name: "活动与审批" }));
    fireEvent.click(await screen.findByRole("button", { name: "核对状态" }));
    await waitFor(() => expect(bridge.reconcileExecution).toHaveBeenCalledExactlyOnceWith("other"));
    expect(bridge.respond).not.toHaveBeenCalled();
    expect(bridge.sendMessage).not.toHaveBeenCalled();
  });

  it("keeps an unknown submit locked when the source card closes and is reopened", async () => {
    const first = snapshot();
    first.pending = first.pending.slice(0, 1);
    const { bridge } = makeBridge(first);
    bridge.respond.mockRejectedValue(new Error("ACK lost"));
    render(<Workbench bridge={bridge} />);
    const open = async () => {
      const list = await openPending(1);
      fireEvent.click(list.getByRole("button", { name: /原生审批/ }));
      return screen.findByRole("button", { name: "允许本次" });
    };
    fireEvent.click(await open());
    await screen.findByText(/发送结果未知/);
    fireEvent.click(within(screen.getByRole("tab", { name: "研究项目" })).getByTitle("关闭标签"));
    const approval = await open();
    expect(approval).toBeDisabled();
    fireEvent.click(approval);
    expect(bridge.respond).toHaveBeenCalledOnce();
  });

  it("waits for native cover before displaying and drops a late cover after unmount", async () => {
    const { bridge } = makeBridge(snapshot());
    const cover = deferred<() => void>();
    const release = vi.fn();
    const hide = vi.spyOn(BrowserClient.prototype, "coverPresentation").mockReturnValue(cover.promise);
    const view = render(<Workbench bridge={bridge} />);
    fireEvent.click(await screen.findByRole("button", { name: "待处理 3 项" }));
    expect(hide).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog", { name: "待处理" })).not.toBeInTheDocument();
    view.unmount();
    await act(async () => cover.resolve(release));
    expect(release).toHaveBeenCalledOnce();
  });
});

it("discovers a hidden Worker without connecting, reflects remote resolution, and opens the exact cached offline card", async () => {
  const { bridge } = makeBridge();
  const target = { hostId: "worker", instanceId: "worker-instance" };
  bridge.remoteHosts.mockResolvedValue([
    {
      id: target.hostId,
      name: "构建设备",
      hostname: "fixture.test",
      apiOrigin: "https://fixture.test",
      remotePort: 43123,
      port: 22,
      username: "user",
      authentication: "ssh-agent",
      node: "/usr/bin/node",
      serverEntry: "/server/cli.js",
      dataDir: "/data",
      tokenFile: "/token",
      revision: 1,
      hostKeySha256: "SHA256:fixture",
    },
  ]);
  let worker: RemoteState = {
    hostId: target.hostId,
    phase: "connected",
    runtime: { instanceId: target.instanceId, role: "worker", phase: "ready", healthy: true, cron: "suspended" },
  };
  let observed = snapshot();
  observed.pending = observed.pending.slice(0, 2);
  bridge.remoteHostState.mockImplementation(async () => worker);
  bridge.remoteSnapshot.mockImplementation(async () => ({ ...target, snapshot: observed }));
  bridge.remoteAgentEngineConfiguration.mockImplementation(async ({ agentId }) => ({ agentId, configurationId: null }));
  bridge.respondRemote.mockImplementation(async ({ requestId, response }) => ({
    state: worker,
    operation: {
      ...target,
      requestId,
      action: "respond",
      target: response.executionId,
      state: "accepted",
      requestHash: "fixture",
      createdAt: "now",
      updatedAt: "now",
    },
    result: { responded: true },
  }));
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  const list = await openPending(2);
  expect(bridge.remoteSnapshot).toHaveBeenCalledWith(target);
  expect(bridge.remoteAgentEngineConfiguration).not.toHaveBeenCalled();
  fireEvent.click(list.getByRole("button", { name: /原生提问.*构建设备/ }));
  const field = await screen.findByLabelText("选择项目方向");
  await waitFor(() => expect(field.closest(".request-block")).toHaveFocus());
  fireEvent.change(field, { target: { value: "Worker 回答" } });
  fireEvent.click(screen.getByRole("button", { name: "提交回答" }));
  await waitFor(() =>
    expect(bridge.respondRemote).toHaveBeenCalledExactlyOnceWith({
      ...target,
      requestId: expect.any(String),
      response: {
        executionId: "e",
        requestId: "77",
        attempt: 1,
        nativeTurnId: "turn",
        answers: { q: ["Worker 回答"] },
      },
    }),
  );
  observed = { ...observed, sequence: 1, pending: observed.pending.slice(0, 1) };
  await screen.findByRole("button", { name: "待处理 1 项" }, { timeout: 4500 });
  const updated = await openPending(1);
  expect(updated.queryByRole("button", { name: /原生提问/ })).not.toBeInTheDocument();
  worker = { hostId: target.hostId, phase: "disconnected" };
  const item = await updated.findByRole("button", { name: /原生审批.*构建设备.*离线.*待核对/ }, { timeout: 4500 });
  fireEvent.click(item);
  const approval = await screen.findByRole("button", { name: "允许本次" });
  expect(approval).toBeDisabled();
  await waitFor(() => expect(approval.closest(".request-block")).toHaveFocus());
  expect(window.location.hash).toContain("remoteInstanceId=worker-instance");
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
  expect(bridge.startRemoteHost).not.toHaveBeenCalled();
  expect(bridge.respondRemote).toHaveBeenCalledOnce();
}, 12000);

it("opens a structured request in its group source and expands and focuses that native card", async () => {
  const value = snapshot();
  value.pending = [value.pending[1]!];
  value.conversations = value.conversations.map((conversation) =>
    conversation.id === "c"
      ? { ...conversation, purpose: { kind: "group-member", groupId: "g", memberId: "m" } }
      : conversation,
  );
  const { bridge } = makeBridge(value);
  const group = {
    id: "g",
    name: "研究群",
    mode: "mentions" as const,
    revision: 1,
    paused: false,
    rounds: { epochId: "epoch", used: 0, manualPaused: false, limitPaused: false },
  };
  bridge.groups.mockResolvedValue([group]);
  bridge.groupSnapshot.mockResolvedValue({
    group,
    messages: [],
    deliveries: [],
    members: [{ id: "m", groupId: "g", agentId: "a", conversationId: "c", completedThrough: 0 }],
    capabilities: { localMentions: true, crossDevice: true, memberTools: true, automaticRouting: true },
  });
  render(<Workbench bridge={bridge} />);
  const list = await openPending(1);
  fireEvent.click(list.getByRole("button", { name: /原生提问/ }));
  const field = await screen.findByLabelText("选择项目方向");
  await waitFor(() => expect(field.closest(".request-block")).toHaveFocus());
  expect(field.closest("details")).toHaveAttribute("open");
  expect(window.location.hash).toBe("#/groups?groupId=g");
  fireEvent.change(field, { target: { value: "群来源回答" } });
  fireEvent.click(screen.getByRole("button", { name: "提交回答" }));
  await waitFor(() =>
    expect(bridge.respond).toHaveBeenCalledWith(
      expect.objectContaining({
        executionId: "e",
        requestId: "77",
        answers: { q: ["群来源回答"] },
      }),
    ),
  );
});
