import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  expect(screen.queryByRole("form", { name: "新建计划" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "新建计划" }));
  expect(screen.getByText("请先创建 Agent 和会话，再创建计划。")).toBeVisible();
  const back = screen.getByRole("button", { name: "返回计划列表" });
  expect(back.closest(".panel-header")).toBeTruthy();
  fireEvent.click(back);
  expect(screen.queryByRole("form", { name: "新建计划" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "新建计划" }));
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
  const confirmation = await screen.findByRole("dialog", { name: "确认立即运行一次" });
  expect(confirmation).toHaveTextContent("目标会话 · 项目");
  expect(confirmation).toHaveTextContent("Asia/Shanghai");
  expect(bridge.runCronPlan).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "确认运行" }));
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
  fireEvent.click(screen.getByRole("button", { name: "新建计划" }));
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
  for (const button of screen.getAllByRole("button", { name: "新建计划" })) fireEvent.click(button);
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
  fireEvent.click(screen.getByRole("button", { name: "新建计划" }));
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
  fireEvent.click(screen.getByRole("button", { name: paused.name }));
  const run = screen.getByRole("button", { name: "立即触发" });
  expect(run).toBeEnabled();
  fireEvent.click(run);
  fireEvent.click(await screen.findByRole("button", { name: "确认运行" }));
  await waitFor(() =>
    expect(bridge.runCronPlan).toHaveBeenCalledWith({
      id: paused.id,
      requestId: expect.any(String),
      expectedRevision: paused.revision,
    }),
  );
});

it("shows the current complete Bash action before confirming a paused manual run", async () => {
  const { bridge } = makeBridge();
  const client = new CronClient(bridge);
  const longPlanName = "长名称" + "abcdefghi".repeat(9);
  const longConversation = "长会话" + "conversation".repeat(10);
  const longDirectory = "/tmp/worker目录/" + "nested".repeat(30);
  const longDevice = "Worker 甲" + "device".repeat(20);
  const bash = {
    command: "printf hello\nprintf world",
    timeoutSeconds: 1800,
    retries: 0,
    failure: "pause",
    notify: "always",
  };
  bridge.cronSnapshot.mockResolvedValue({
    timezone: "UTC",
    ready: true,
    plans: [
      {
        ...plan,
        name: longPlanName,
        enabled: false,
        revision: 4,
        action: { type: "bash", payload: { conversationId: "conversation", ...bash } },
      },
    ],
    runs: [],
  });
  render(
    <CronPage
      client={client}
      snapshot={{
        ...emptySnapshot(),
        agents: [{ id: "agent", engine: "codex" }],
        conversations: [{ id: "conversation", agentId: "agent", cwd: longDirectory, title: longConversation }],
      }}
      remote
      deviceLabel={longDevice}
      active
      ready
      onConversation={() => {}}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "立即触发" }));
  const confirm = await screen.findByRole("dialog", { name: "确认运行一次 Bash" });
  expect(confirm).toHaveTextContent(longPlanName);
  expect(confirm).toHaveTextContent(longDevice);
  expect(confirm).toHaveTextContent(longConversation);
  expect(confirm).toHaveTextContent(longDirectory);
  const preview = within(confirm).getByRole("region", { name: "确认 Bash 命令" });
  const content = preview.parentElement!;
  expect(content).toHaveClass("grid", "min-w-0", "shrink-0", "wrap-anywhere");
  expect(content).toHaveTextContent(longPlanName);
  expect(content).toHaveTextContent(longConversation);
  expect(content).toHaveTextContent(longDirectory);
  expect(confirm).toHaveTextContent("printf hello printf world");
  expect(confirm).toHaveTextContent("每次完成");
  expect(bridge.runCronPlan).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "确认运行" }));
  await waitFor(() =>
    expect(bridge.runCronPlan).toHaveBeenCalledWith({
      id: "plan",
      requestId: expect.any(String),
      expectedRevision: 4,
    }),
  );
});

it("loads the selected Bash run output only when opening its history", async () => {
  const { bridge } = makeBridge();
  const client = new CronClient(bridge);
  const summary = {
    id: "history-run",
    executionId: "shell-execution",
    planId: plan.id,
    planRevision: 1,
    action: { type: "bash", payload: { conversationId: "conversation" } },
    state: "completed" as const,
    source: "manual" as const,
    scheduledAt: plan.createdAt,
    coveredThrough: plan.createdAt,
    createdAt: plan.createdAt,
    updatedAt: plan.createdAt,
    bash: { attempts: [{ state: "completed" as const, startedAt: plan.createdAt, exitCode: 0 }] },
  };
  bridge.cronSnapshot.mockResolvedValue({ timezone: "UTC", ready: true, plans: [plan], runs: [summary] });
  bridge.cronRunDetails.mockResolvedValue({
    ...summary,
    action: { ...summary.action, payload: { ...summary.action.payload, command: "printf stored" } },
    bash: { attempts: [{ ...summary.bash.attempts[0]!, output: "stored historical output" }] },
  });
  const props = { client, snapshot: emptySnapshot(), active: true, ready: true, onConversation: vi.fn() };
  const view = render(<CronPage {...props} />);
  await screen.findByText("手动触发的运行详情");
  expect(bridge.cronRunDetails).not.toHaveBeenCalled();
  view.rerender(<CronPage {...props} focusedRun="history-run" />);
  expect(await screen.findByText("stored historical output")).toBeVisible();
  expect(bridge.cronRunDetails).toHaveBeenCalledWith({ runId: "history-run" });
  fireEvent.click(screen.getByRole("button", { name: "打开该次运行的会话" }));
  expect(props.onConversation).toHaveBeenCalledWith("conversation");
});

it("encodes common weekly schedules and keeps the raw expression available in advanced mode", async () => {
  const { bridge } = makeBridge();
  const client = new CronClient(bridge);
  render(<CronPage client={client} snapshot={emptySnapshot()} active ready onConversation={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "新建计划" }));
  expect(screen.getByLabelText("计划类型")).toHaveValue("daily");
  fireEvent.change(screen.getByLabelText("计划类型"), { target: { value: "advanced" } });
  expect(screen.getByLabelText("Cron 表达式")).toHaveValue("0 9 * * *");
  fireEvent.change(screen.getByLabelText("计划类型"), { target: { value: "weekly" } });
  fireEvent.change(screen.getByLabelText("星期"), { target: { value: "3" } });
  fireEvent.change(screen.getByLabelText("执行时间"), { target: { value: "09:15" } });
  fireEvent.change(screen.getByLabelText("计划类型"), { target: { value: "advanced" } });
  expect(screen.getByLabelText("Cron 表达式")).toHaveValue("15 9 * * 3");

  fireEvent.change(screen.getByLabelText("Cron 表达式"), { target: { value: "15 */2 9-17 * * MON-FRI" } });
  fireEvent.change(screen.getByLabelText("计划类型"), { target: { value: "weekly" } });
  fireEvent.change(screen.getByLabelText("星期"), { target: { value: "4" } });
  fireEvent.change(screen.getByLabelText("执行时间"), { target: { value: "08:35" } });
  expect(client.draft.expression).toBe("35 8 * * 4");
  fireEvent.change(screen.getByLabelText("计划类型"), { target: { value: "advanced" } });
  expect(screen.getByLabelText("Cron 表达式")).toHaveValue("15 */2 9-17 * * MON-FRI");
});

it("filters the plan table and keeps the list state while opening and closing a detail", async () => {
  const { bridge } = makeBridge();
  const client = new CronClient(bridge);
  const paused = { ...plan, id: "paused-plan", name: "周报提醒", enabled: false };
  bridge.cronSnapshot.mockResolvedValue({
    timezone: "Asia/Shanghai",
    ready: true,
    plans: [plan, paused],
    runs: [],
  });
  render(<CronPage client={client} snapshot={emptySnapshot()} active ready onConversation={() => {}} />);
  const table = await screen.findByRole("table", { name: "计划列表" });
  const region = screen.getByRole("region", { name: "计划表格可横向滚动" });
  expect(table).toHaveAttribute("data-slot", "table");
  expect(region).toHaveAttribute("tabindex", "0");
  expect(table.parentElement).toBe(region);
  expect(within(table).getAllByRole("columnheader")).toHaveLength(7);
  const query = screen.getByRole("searchbox", { name: "搜索计划" });
  fireEvent.change(query, { target: { value: "提醒" } });
  expect(screen.queryByRole("button", { name: "每日检查" })).not.toBeInTheDocument();
  const status = screen.getByRole("combobox", { name: "计划状态" });
  fireEvent.change(status, { target: { value: "enabled" } });
  expect(screen.getByText("没有匹配的计划。")).toBeVisible();
  fireEvent.change(status, { target: { value: "paused" } });
  const row = screen.getByRole("button", { name: paused.name });
  const pane = screen.getByRole("complementary", { hidden: true });
  const header = pane.querySelector<HTMLElement>(":scope > header")!;
  const revealHeading = vi.fn();
  const revealPane = vi.fn();
  header.scrollIntoView = revealHeading;
  pane.scrollIntoView = revealPane;
  fireEvent.click(row);
  expect(screen.getByRole("heading", { name: paused.name })).toBeVisible();
  await waitFor(() => expect(screen.getByRole("complementary", { name: "计划详情或编辑" })).toHaveFocus());
  expect(revealHeading).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
  expect(revealPane).not.toHaveBeenCalled();
  expect(row.closest("tr")).toHaveAttribute("data-state", "selected");
  fireEvent.click(screen.getByRole("button", { name: "关闭计划详情" }));
  expect(screen.queryByRole("heading", { name: paused.name })).not.toBeInTheDocument();
  expect(query).toHaveValue("提醒");
  expect(status).toHaveValue("paused");
  await waitFor(() => expect(row).toHaveFocus());
  fireEvent.click(row);
  expect(screen.getByRole("heading", { name: paused.name })).toBeVisible();
  expect(bridge.editCronPlan).not.toHaveBeenCalled();
});

it("returns from editing to precisely the open plan detail at the top of the side pane", async () => {
  const { bridge } = makeBridge();
  bridge.cronSnapshot.mockResolvedValue({ timezone: "UTC", ready: true, plans: [plan], runs: [] });
  const client = new CronClient(bridge);
  render(
    <CronPage
      client={client}
      active
      ready
      snapshot={emptySnapshot()}
      onConversation={() => {}}
      back={{ label: "返回远端会话", onBack: () => {} }}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: plan.name }));
  fireEvent.click(screen.getByRole("button", { name: "编辑" }));
  expect(screen.queryByRole("button", { name: "返回远端会话" })).toBeNull();
  const back = screen.getByRole("button", { name: "返回计划详情" });
  expect(back.closest(".panel-header")).toBeTruthy();
  fireEvent.click(back);
  expect(screen.getByRole("button", { name: "编辑" })).toBeVisible();
  expect(screen.getByRole("button", { name: "返回远端会话" })).toBeVisible();
});

it("uses the shared field and mono editor for Bash without changing schedule or message mode", async () => {
  const { bridge } = makeBridge();
  const client = new CronClient(bridge);
  render(<CronPage client={client} snapshot={emptySnapshot()} active ready onConversation={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "新建计划" }));
  const type = screen.getByLabelText("动作类型");
  fireEvent.change(type, { target: { value: "bash" } });
  const command = screen.getByLabelText("Bash 命令");
  expect(command).toHaveAttribute("data-variant", "mono");
  expect(command.closest('[data-slot="field"]')).not.toBeNull();
  fireEvent.change(command, { target: { value: "printf 'hello'" } });
  fireEvent.change(type, { target: { value: "message" } });
  expect(screen.getByLabelText("发送消息")).not.toHaveAttribute("data-variant", "mono");
  fireEvent.change(type, { target: { value: "bash" } });
  expect(screen.getByLabelText("Bash 命令")).toHaveValue("printf 'hello'");
  expect(bridge.createCronPlan).not.toHaveBeenCalled();
});
