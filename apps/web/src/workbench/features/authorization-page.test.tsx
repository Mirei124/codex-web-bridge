import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AuthorizationPage } from "./authorization-page";
import { Workbench } from "../Workbench";
import { emptySnapshot, makeBridge } from "../test-bridge";
import type { RuntimeSnapshot } from "@cwb/desktop-contracts";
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
afterEach(cleanup);
describe("global authorization management", () => {
  it("shows all Agents, filters actual visibility, preserves hidden answers and targets exact requests", async () => {
    const { bridge } = makeBridge();
    const open = vi.fn();
    render(
      <AuthorizationPage bridge={bridge} snapshot={snapshot()} ready onRefresh={() => {}} onOpenConversation={open} />,
    );
    expect(screen.getAllByRole("heading", { name: "研究助理" })).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "开发助理" })).toBeVisible();
    fireEvent.change(screen.getByLabelText("选择项目方向"), { target: { value: "未提交草稿" } });
    fireEvent.click(screen.getByRole("radio", { name: "需核对" }));
    expect(screen.queryByLabelText("选择项目方向")).not.toBeVisible();
    expect(screen.queryByRole("button", { name: "允许本次" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "待回答" }));
    expect(screen.getByLabelText("选择项目方向")).toHaveValue("未提交草稿");
    fireEvent.click(screen.getByRole("button", { name: "提交回答" }));
    await waitFor(() =>
      expect(bridge.respond).toHaveBeenCalledWith({
        executionId: "e",
        requestId: "77",
        attempt: 1,
        nativeTurnId: "turn",
        answers: { q: ["未提交草稿"] },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "查看会话" }));
    expect(open).toHaveBeenCalledWith("c");
  });
  it("reconciles unknown executions using only the readonly bridge operation", async () => {
    const { bridge } = makeBridge();
    render(
      <AuthorizationPage
        bridge={bridge}
        snapshot={snapshot()}
        ready
        onRefresh={() => {}}
        onOpenConversation={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "需核对" }));
    fireEvent.click(screen.getByRole("button", { name: "核对执行状态" }));
    await waitFor(() => expect(bridge.reconcileExecution).toHaveBeenCalledWith("other"));
    expect(bridge.respond).not.toHaveBeenCalled();
    expect(bridge.sendMessage).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "允许本次" })).not.toBeInTheDocument();
  });
  it("keeps global filters when the navigation Agent changes and has no session/permanent grant controls", async () => {
    const { bridge } = makeBridge(snapshot());
    render(<Workbench bridge={bridge} />);
    fireEvent.click(await screen.findByRole("button", { name: /授权管理/ }));
    fireEvent.change(await screen.findByLabelText("按 Agent 筛选"), { target: { value: "b" } });
    fireEvent.click(screen.getByRole("radio", { name: "需核对" }));
    expect(screen.queryByRole("button", { name: "开发助理 Codex" })).not.toBeInTheDocument();
    window.history.replaceState(null, "", "#/authorizations?agentId=a");
    fireEvent(
      window,
      new HashChangeEvent("hashchange", { newURL: window.location.origin + "/#/authorizations?agentId=a" }),
    );
    expect(screen.getByRole("heading", { level: 1, name: "授权管理" })).toBeVisible();
    expect(screen.getByLabelText("按 Agent 筛选")).toHaveValue("b");
    expect(screen.getByRole("radio", { name: "需核对" })).toBeChecked();
    expect(screen.queryByRole("button", { name: /永久|本会话/ })).not.toBeInTheDocument();
  });
  it("shows empty states and disables responses when disconnected", () => {
    const { bridge } = makeBridge();
    const view = render(
      <AuthorizationPage
        bridge={bridge}
        snapshot={emptySnapshot()}
        ready
        onRefresh={() => {}}
        onOpenConversation={() => {}}
      />,
    );
    expect(screen.getByRole("heading", { name: "暂时没有待处理请求" })).toBeVisible();
    view.unmount();
    render(
      <AuthorizationPage
        bridge={bridge}
        snapshot={snapshot()}
        ready={false}
        onRefresh={() => {}}
        onOpenConversation={() => {}}
      />,
    );
    expect(screen.getByRole("button", { name: "允许本次" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "提交回答" })).toBeDisabled();
  });
});
