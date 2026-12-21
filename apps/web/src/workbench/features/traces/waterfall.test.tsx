import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { TraceWaterfall } from "./waterfall";
import type { RuntimeTraceItem, StoredExecution } from "@cwb/runtime-core";

afterEach(cleanup);
const start = "2026-12-18T00:00:00.000Z";
const finish = "2026-12-18T00:00:01.500Z";
const tool: RuntimeTraceItem = {
  conversationId: "c",
  agentId: "a",
  executionId: "e",
  attempt: 1,
  nativeThreadId: "thread",
  nativeTurnId: "turn",
  itemId: "command",
  revision: 2,
  kind: "tool",
  toolKind: "command",
  state: "completed",
  name: "test command",
  firstObservedAt: start,
  observedAt: finish,
  truncatedFields: [],
  timing: { source: "engine", durationMs: 1200, observedWindow: { startedAt: start, finishedAt: finish } },
};
const execution: StoredExecution = {
  id: "e",
  conversationId: "c",
  agentId: "a",
  input: "test",
  status: "completed",
  attempts: 1,
  output: "done",
};
it("uses the recorded observed window for placement while labeling the separate engine duration", () => {
  render(<TraceWaterfall items={[tool]} executions={[execution]} pending={[]} steering={[]} />);
  const graph = screen.getByRole("region", { name: "公开事件时间线" });
  expect(within(graph).getByText("跨度 1.50 s")).toBeInTheDocument();
});

it("interleaves journal-backed requests and tools, exposes detail via sequence strip and omits never-started tasks", () => {
  render(
    <TraceWaterfall
      items={[tool]}
      executions={[
        execution,
        { ...execution, id: "queued", attempts: 0, status: "queued" },
        { ...execution, id: "cancelled", attempts: 0, status: "cancelled" },
      ]}
      pending={[]}
      steering={[]}
      activity={[
        { sequence: 1, executionId: "e", kind: "input" },
        {
          sequence: 2,
          executionId: "e",
          kind: "request",
          requestId: 7,
          attempt: 1,
          requestKind: "approval",
          state: "pending",
          summary: "read fixture",
        },
        { sequence: 3, executionId: "e", kind: "tool", attempt: 1, itemId: tool.itemId },
        {
          sequence: 4,
          executionId: "e",
          kind: "request",
          requestId: 7,
          state: "resolved",
          decision: "accept",
          responseAccepted: true,
        },
        { sequence: 5, executionId: "e", kind: "reply", attempt: 1 },
      ]}
    />,
  );
  const list = document.querySelector(".trace-waterfall-list")!;
  expect(Array.from(list.querySelectorAll("button")).map((button) => button.getAttribute("aria-label"))).toEqual([
    "第 1 轮 用户输入",
    "第 1 轮 授权请求",
    "第 1 轮 test command",
    "第 1 轮 授权请求",
    "第 1 轮 助手回复",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "按顺序定位第 1 轮 用户输入" }));
  const detail = screen.getByRole("complementary", { name: "本轮调用详情" });
  expect(within(detail).getByText("test")).toBeVisible();
  fireEvent.click(within(list as HTMLElement).getAllByRole("button", { name: "第 1 轮 授权请求" })[1]!);
  expect(within(detail).getAllByText("read fixture")).toHaveLength(1);
  expect(within(detail).getByText(/回复已被接收/)).toBeVisible();
  expect(detail.querySelector("[data-trace-selected]")).toHaveTextContent("回复已被接收");
  fireEvent.click(within(list as HTMLElement).getByRole("button", { name: "第 1 轮 test command" }));
  expect(within(detail).getAllByText("test")).toHaveLength(1);
  expect(detail.querySelector("[data-trace-selected]")).toHaveTextContent("test command");
  fireEvent.click(within(list as HTMLElement).getByRole("button", { name: "第 1 轮 用户输入" }));
  fireEvent.click(within(detail).getByRole("button", { name: "关闭详情" }));
  expect(screen.queryByRole("complementary", { name: "本轮调用详情" })).toBeNull();
  expect(screen.getByRole("button", { name: "第 1 轮 用户输入" })).toHaveFocus();
});
