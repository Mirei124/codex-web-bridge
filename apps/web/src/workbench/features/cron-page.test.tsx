import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CronPlan } from "@cwb/runtime-core";
import { makeBridge, emptySnapshot } from "../test-bridge";
import { CronClient } from "./cron/client";
import { CronPage } from "./cron-page";
afterEach(cleanup);
const plan: CronPlan = {
  id: "plan",
  name: "每日检查",
  expression: "0 9 * * *",
  action: { type: "agent.message", payload: { conversationId: "conversation", input: "检查进度" } },
  enabled: true,
  revision: 1,
  createdAt: "2026-11-10T00:00:00Z",
  updatedAt: "2026-11-10T00:00:00Z",
  nextDue: "2026-11-11T01:00:00Z",
  cursorTimezone: "Asia/Shanghai",
};
it("opens without an Agent and retains create fields across rejected submission", async () => {
  const { bridge } = makeBridge(),
    client = new CronClient(bridge);
  const view = render(<CronPage client={client} snapshot={emptySnapshot()} active ready onConversation={() => {}} />);
  await screen.findByText("Asia/Shanghai");
  expect(screen.getByText("请先创建 Agent 和会话，再创建计划。")).toBeVisible();
  fireEvent.change(screen.getByLabelText("名称"), { target: { value: "中文任务" } });
  fireEvent.change(screen.getByLabelText("发送消息"), { target: { value: "中文内容" } });
  // Exercise the submit handler with controlled service validation; native required constraints remain on real controls.
  fireEvent.submit(screen.getByRole("form", { name: "新建计划" }));
  await screen.findByRole("alert");
  expect(screen.getByLabelText("名称")).toHaveValue("中文任务");
  view.rerender(<CronPage client={client} snapshot={emptySnapshot()} active={false} ready onConversation={() => {}} />);
  expect(screen.queryByRole("heading", { name: "计划任务" })).toBeNull();
  view.rerender(<CronPage client={client} snapshot={emptySnapshot()} active ready onConversation={() => {}} />);
  expect(screen.getByLabelText("发送消息")).toHaveValue("中文内容");
});
it("shows device timezone, fixed conversation and unknown state without allowing busy edits", async () => {
  const { bridge } = makeBridge(),
    client = new CronClient(bridge),
    open = vi.fn();
  bridge.cronSnapshot.mockResolvedValue({
    timezone: "Asia/Shanghai",
    ready: true,
    plans: [plan],
    runs: [
      {
        id: "run",
        executionId: "execution",
        planId: plan.id,
        planRevision: 1,
        action: plan.action,
        state: "unknown",
        source: "manual",
        scheduledAt: plan.createdAt,
        coveredThrough: plan.createdAt,
        createdAt: plan.createdAt,
        updatedAt: plan.createdAt,
      },
    ],
  });
  render(
    <CronPage
      client={client}
      snapshot={{
        ...emptySnapshot(),
        agents: [{ id: "a", name: "助理", engine: "codex" }],
        conversations: [{ id: "conversation", title: "项目", agentId: "a", cwd: "/tmp" }],
      }}
      active
      ready
      onConversation={open}
    />,
  );
  await screen.findByRole("heading", { name: "每日检查" });
  expect(screen.getByText("存在结果未确认的执行，请回到会话核对。不会自动重发。")).toBeVisible();
  expect(screen.getByRole("button", { name: "编辑" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "打开会话" }));
  expect(open).toHaveBeenCalledWith("conversation");
  expect(screen.getByText(/下次：2026年11月11日 09:00/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "立即触发" }));
  await waitFor(() => expect(bridge.runCronPlan).toHaveBeenCalledTimes(1));
  const check = await screen.findByRole("button", { name: "只读核对原操作" });
  expect(check).toBeEnabled();
  expect(screen.getByRole("button", { name: "立即触发" })).toBeDisabled();
  fireEvent.click(check);
  await waitFor(() => expect(bridge.cronManualReceipt).toHaveBeenCalledTimes(1));
  expect(bridge.runCronPlan).toHaveBeenCalledTimes(1);
});
it("excludes all dedicated member/worker conversations from new cron targets", async () => {
  const { bridge } = makeBridge(),
    client = new CronClient(bridge),
    snapshot = {
      ...emptySnapshot(),
      agents: [{ id: "a", engine: "codex" }],
      conversations: [
        { id: "private", agentId: "a", cwd: "/tmp", title: "普通私聊" },
        {
          id: "group",
          agentId: "a",
          cwd: "/tmp",
          title: "群专用",
          purpose: { kind: "group-member" as const, groupId: "g", memberId: "m" },
        },
        {
          id: "worker",
          agentId: "a",
          cwd: "/tmp",
          title: "worker专用",
          purpose: { kind: "group-worker" as const, groupId: "other", memberId: "worker" },
        },
      ],
    };
  render(<CronPage client={client} snapshot={snapshot} active ready onConversation={() => {}} />);
  await screen.findByText("Asia/Shanghai");
  expect(screen.getByRole("option", { name: /普通私聊/ })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: /群专用/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("option", { name: /worker专用/ })).not.toBeInTheDocument();
});

it("associates every label and heading within its own mounted page, even for equal plan IDs", async () => {
  const a = makeBridge(),
    b = makeBridge(),
    clients = [new CronClient(a.bridge), new CronClient(b.bridge)];
  for (const f of [a, b])
    f.bridge.cronSnapshot.mockResolvedValue({ timezone: "UTC", ready: true, plans: [plan], runs: [] });
  render(
    <>
      <CronPage client={clients[0]!} snapshot={emptySnapshot()} active ready onConversation={() => {}} />
      <CronPage client={clients[1]!} snapshot={emptySnapshot()} active ready onConversation={() => {}} />
    </>,
  );
  await waitFor(() => expect(screen.getAllByRole("heading", { name: plan.name })).toHaveLength(2));
  const inputs = screen.getAllByLabelText("名称");
  expect(inputs[0]?.id).not.toBe(inputs[1]?.id);
  const ids = [...document.querySelectorAll("[id]")].map((node) => node.id);
  expect(new Set(ids).size).toBe(ids.length);
  fireEvent.change(inputs[1]!, { target: { value: "second only" } });
  expect(clients[0]!.draft.name).toBe("");
  expect(clients[1]!.draft.name).toBe("second only");
});

it("submits a one-time reminder with device wall time and can manually run it while paused", async () => {
  const { bridge } = makeBridge();
  const client = new CronClient(bridge);
  const { expression: _expression, ...base } = plan;
  const once = {
    ...base,
    name: "回访提醒",
    once: { localAt: "2026-12-09T09:30", timezone: "Asia/Shanghai" },
  };
  const paused = { ...once, enabled: false, pauseReason: "user" as const };
  bridge.createCronPlan.mockResolvedValue(once);
  bridge.cronSnapshot.mockResolvedValue({ timezone: "Asia/Shanghai", ready: true, plans: [paused], runs: [] });
  render(
    <CronPage
      client={client}
      snapshot={{
        ...emptySnapshot(),
        agents: [{ id: "agent", engine: "codex" }],
        conversations: [{ id: "conversation", agentId: "agent", cwd: "/tmp", title: "回访" }],
      }}
      active
      ready
      onConversation={() => {}}
    />,
  );
  await screen.findByRole("heading", { name: paused.name });
  fireEvent.change(screen.getByLabelText("名称"), { target: { value: once.name } });
  fireEvent.change(screen.getByLabelText("绑定会话"), { target: { value: "conversation" } });
  fireEvent.change(screen.getByLabelText("计划类型"), { target: { value: "once" } });
  expect(screen.queryByLabelText("Cron 表达式")).toBeNull();
  expect(screen.getByLabelText("日期与时间")).toHaveAccessibleDescription("执行设备时区 · Asia/Shanghai");
  fireEvent.change(screen.getByLabelText("日期与时间"), { target: { value: once.once.localAt } });
  fireEvent.change(screen.getByLabelText("发送消息"), { target: { value: "检查进度" } });
  fireEvent.click(screen.getByRole("button", { name: "创建并启用" }));
  await waitFor(() => expect(bridge.createCronPlan).toHaveBeenCalledTimes(1));
  expect(bridge.createCronPlan.mock.calls[0]?.[0]).toEqual({
    id: expect.any(String),
    name: once.name,
    localAt: once.once.localAt,
    conversationId: "conversation",
    input: "检查进度",
  });
  const run = screen.getByRole("button", { name: "立即触发" });
  expect(run).toBeEnabled();
  fireEvent.click(run);
  await waitFor(() =>
    expect(bridge.runCronPlan).toHaveBeenCalledWith({ id: paused.id, requestId: expect.any(String) }),
  );
});
