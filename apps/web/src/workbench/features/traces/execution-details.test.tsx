import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { RuntimeTraceItem, StoredExecution } from "@cwb/runtime-core";
import { TraceTimeline } from "./view";
import { traceMessageSummary } from "./timeline-data";
afterEach(cleanup);
const execution: StoredExecution = {
  id: "e",
  conversationId: "c",
  agentId: "a",
  input: "Original user\n  exact spacing",
  output: "Original assistant\nsecond line",
  status: "completed",
  attempts: 1,
  effectivePreferences: { preferencesRevision: 3, model: "historical/model", reasoningEffort: "engine-default" },
  resolvedReasoningEffort: "high",
};
const observed = "2026-11-20T01:00:00.000Z",
  updated = "2026-11-20T01:00:01.000Z";
const item: RuntimeTraceItem = {
  executionId: "e",
  conversationId: "c",
  agentId: "a",
  attempt: 1,
  nativeThreadId: "thread",
  nativeTurnId: "turn",
  itemId: "tool",
  revision: 1,
  state: "running",
  kind: "tool",
  toolKind: "command",
  name: "safe command",
  input: "safe input",
  output: "bounded output",
  truncatedFields: ["output"],
  firstObservedAt: observed,
  observedAt: updated,
  timing: { source: "engine", startedAt: observed, observedWindow: { startedAt: observed } },
};
function props() {
  return {
    executions: [execution],
    agent: { id: "a", engine: "codex", name: "Current Agent name" },
    state: {
      items: [{ sequence: 1, item }],
      availability: "recorded" as const,
      loading: false,
      hasMore: false,
      limited: false,
    },
    pending: [],
    refresh: vi.fn(),
    more: vi.fn(),
  };
}
it("uses a compact original-input summary and expands unchanged text with only the historical effective model and resolved effort", () => {
  const p = props();
  render(<TraceTimeline {...p} />);
  const row = screen.getByRole("button", { name: "第 1 轮 safe command" });
  expect(screen.queryByRole("button", { name: /Original user exact spacing/ })).not.toBeInTheDocument();
  expect(screen.queryByText("模型：historical/model")).toBeNull();
  fireEvent.click(row);
  expect(screen.getByRole("complementary", { name: "本轮调用详情" })).toBeVisible();
  expect(screen.getByText("模型：historical/model")).toBeVisible();
  expect(screen.getByText("推理等级：high")).toBeVisible();
  const raw = Array.from(document.querySelectorAll("pre")).map((node) => node.textContent);
  expect(raw).toContain(execution.input);
  expect(raw).toContain(execution.output);
  expect(screen.getByRole("heading", { name: "第 1 轮调用详情", level: 3 })).toBeVisible();
  expect(screen.getByText("主回合总耗时未记录")).toBeVisible();
});
it("shows source-labelled observed times and start-only engine timing without inventing a finish or full-turn duration", () => {
  render(<TraceTimeline {...props()} />);
  fireEvent.click(screen.getByRole("button", { name: "第 1 轮 用户输入" }));
  const tool = screen.getByRole("heading", { name: /safe command/ }).closest("section")!;
  expect(
    within(tool)
      .getByText(/^首次观察：/)
      .querySelector("time"),
  ).toHaveAttribute("datetime", observed);
  expect(
    within(tool)
      .getByText(/^最近观察：/)
      .querySelector("time"),
  ).toHaveAttribute("datetime", updated);
  expect(
    within(tool)
      .getByText(/^引擎开始：/)
      .querySelector("time"),
  ).toHaveAttribute("datetime", observed);
  expect(within(tool).getByText("引擎结束：未记录")).toBeVisible();
  expect(within(tool).getByText("观察窗口结束：未记录")).toBeVisible();
  expect(within(tool).getByText("部分内容已省略：output")).toBeVisible();
  expect(screen.queryByText(/已记录观察区间/)).toBeNull();
});
it("keeps missing historical metadata explicit and risk/request/auxiliary states discoverable while the row is closed", () => {
  const p = props();
  render(
    <TraceTimeline
      {...p}
      executions={[
        { ...execution, status: "unknown", effectivePreferences: undefined, resolvedReasoningEffort: undefined },
      ]}
      pending={[
        {
          conversationId: "c",
          executionId: "e",
          requestId: 1,
          method: "approval",
          kind: "approval",
          state: "unknown",
          params: {},
        },
      ]}
      title={{ executionId: "e", state: "unknown", startedAt: observed, stopConfirmed: false }}
    />,
  );
  const row = screen.getByRole("button", { name: "第 1 轮 用户输入" });
  expect(screen.getByText(/有 1 个授权或提问待处理/)).toBeVisible();
  expect(row).toHaveAttribute("aria-pressed", "false");
  expect(row).toHaveTextContent(/需要核对.*请求 1.*名称辅助收尾待确认/);
  fireEvent.click(row);
  expect(screen.getByText("模型：未记录")).toBeVisible();
  expect(screen.getByText("推理等级：未记录")).toBeVisible();
});
it("preserves explicit paging/read errors and does not present browser continuation input as user-authored text", () => {
  const p = props();
  render(
    <TraceTimeline
      {...p}
      executions={[
        {
          ...execution,
          input: "INTERNAL_PLACEHOLDER",
          origin: {
            kind: "browser-continuation",
            intentId: "i",
            takeoverId: "t",
            sourceExecutionId: "source",
            sourceAttempt: 1,
          },
        },
      ]}
      state={{ ...p.state, limited: true, hasMore: true, error: "Read failed" }}
    />,
  );
  expect(screen.getByText("Read failed")).toBeVisible();
  expect(screen.getByText(/显示预算已省略/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "第 1 轮 系统通知" }));
  expect(screen.queryByText("INTERNAL_PLACEHOLDER")).toBeNull();
  expect(screen.getByRole("heading", { name: "系统通知" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "继续读取历史轨迹" }));
  expect(p.more).toHaveBeenCalledOnce();
  expect(p.refresh).not.toHaveBeenCalled();
});
it("bounds display summaries by Unicode code points without changing the original input", () => {
  const original = { ...execution, input: "  🙂\n".repeat(110) };
  const summary = traceMessageSummary(original);
  expect(Array.from(summary)).toHaveLength(101);
  expect(summary.endsWith("…")).toBe(true);
  expect(summary).not.toContain("\n");
  expect(original.input).toBe("  🙂\n".repeat(110));
});

it("reads the selected event's attempt only after opening engine info and keeps public tools separate from calls", async () => {
  const readContext = vi.fn(async (_id: string, attempt: number) =>
    attempt === 1
      ? {
          engine: "codex" as const,
          attempt,
          applicationPrompt: true,
          limited: false,
          tools: [{ name: "catalog_read", source: "codex-mcp" as const, server: "manuals" }],
          baseInstructions: { text: "native instructions only", truncated: false },
          attemptInfo: {
            cwd: "/tmp/fixture",
            startedAt: observed,
            finishedAt: updated,
            state: "completed" as const,
            nativeStarted: true,
            memoryIncluded: true,
          },
          prompt: { text: "original frozen prompt", truncated: false },
          background: { text: "original frozen memory", truncated: false },
          verifiedSkills: ["fixture-skill"],
        }
      : undefined,
  );
  const p = props();
  const { rerender } = render(
    <TraceTimeline {...p} executions={[{ ...execution, status: "running", attempts: 2 }]} readContext={readContext} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "第 1 轮 用户输入" }));
  const detail = screen.getByRole("complementary", { name: "本轮调用详情" });
  expect(readContext).not.toHaveBeenCalled();
  const summary = within(detail).getByText("本轮引擎信息");
  const disclosure = summary.closest("details") as HTMLDetailsElement;
  disclosure.open = true;
  fireEvent(disclosure, new Event("toggle"));
  await within(detail).findByText("基础提示不可用。");
  expect(readContext).toHaveBeenCalledWith("e", 2);
  fireEvent.change(within(detail).getByRole("spinbutton", { name: "执行尝试" }), { target: { value: "1" } });
  await within(detail).findByText("catalog_read");
  expect(within(detail).getByText("safe command")).toBeVisible();
  expect(within(detail).getByText(/Codex 仅公开 MCP/)).toBeVisible();
  expect(within(detail).getByText("Agent 启动提示")).toBeVisible();
  expect(within(detail).getByText("工作目录：/tmp/fixture")).toBeVisible();
  expect(within(detail).getByText(/主回合总耗时：/)).toBeVisible();
  expect(within(detail).getByText("fixture-skill")).toBeVisible();
  expect(within(detail).getByText("original frozen prompt")).not.toBeVisible();
  expect(within(detail).getByText("native instructions only")).not.toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "只读刷新" }));
  expect(readContext).toHaveBeenLastCalledWith("e", 1);
  const previousCalls = readContext.mock.calls.length;
  rerender(<TraceTimeline {...p} executions={[{ ...execution, attempts: 2 }]} readContext={readContext} />);
  expect(readContext.mock.calls.length).toBeGreaterThan(previousCalls);
  expect(readContext).toHaveBeenLastCalledWith("e", 1);
  fireEvent.click(screen.getByRole("button", { name: "第 1 轮 safe command" }));
  const toolDisclosure = within(detail).getByText("本轮引擎信息").closest("details") as HTMLDetailsElement;
  toolDisclosure.open = true;
  fireEvent(toolDisclosure, new Event("toggle"));
  await within(detail).findByText("catalog_read");
  expect(within(detail).getByRole("spinbutton", { name: "执行尝试" })).toHaveValue(1);
  expect(within(detail).getAllByText("safe input")).toHaveLength(1);
  expect(within(detail).getAllByText("bounded output")).toHaveLength(1);
});
