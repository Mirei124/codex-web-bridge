import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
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
  const list = document.querySelector("[data-slot=trace-event-list]")!;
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

it("uses separate interactive marker and visual shapes for recorded points, engine spans, and observed intervals", () => {
  render(
    <TraceWaterfall
      items={[
        {
          ...tool,
          itemId: "point",
          name: "point",
          timing: { source: "engine", startedAt: start, finishedAt: start, durationMs: 0 },
        },
        {
          ...tool,
          itemId: "short",
          name: "short",
          timing: { source: "engine", startedAt: start, finishedAt: "2026-12-18T00:00:00.001Z", durationMs: 1 },
        },
        { ...tool, itemId: "window", name: "window" },
      ]}
      executions={[execution]}
      pending={[]}
      steering={[]}
    />,
  );
  const point = screen.getByRole("button", { name: "定位第 1 轮 point" });
  const short = screen.getByRole("button", { name: "定位第 1 轮 short" });
  const observed = screen.getByRole("button", { name: "定位第 1 轮 window" });
  expect(point).toHaveAttribute("data-point", "true");
  expect(point).not.toHaveAttribute("data-observed");
  expect(short).not.toHaveAttribute("data-point");
  expect(observed).toHaveAttribute("data-observed", "true");
  for (const marker of [point, short, observed]) {
    expect(marker).toHaveAttribute("data-slot", "timeline-marker");
    expect(marker.nextElementSibling).toHaveAttribute("data-slot", "timeline-marker-shape");
    expect(marker.nextElementSibling).toHaveAttribute("aria-hidden", "true");
    expect(marker).toHaveClass("min-w-[var(--timeline-marker-hit-width)]");
    expect(marker.nextElementSibling).not.toHaveClass("min-w-[var(--timeline-marker-hit-width)]");
  }
  fireEvent.click(short);
  expect(short).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "第 1 轮 short" })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "关闭详情" }));
  expect(screen.getByRole("button", { name: "第 1 轮 short" })).toHaveFocus();
});

it("reveals the restored row through an independently scrolling device pane", () => {
  render(
    <div data-testid="device" style={{ overflowY: "auto" }}>
      <TraceWaterfall items={[tool]} executions={[execution]} pending={[]} steering={[]} />
    </div>,
  );
  fireEvent.click(screen.getByRole("button", { name: "定位第 1 轮 test command" }));
  const device = screen.getByTestId("device");
  const list = device.querySelector<HTMLElement>("[data-slot=trace-event-list]")!;
  const row = screen.getByRole("button", { name: "第 1 轮 test command" });
  const header = list.querySelector<HTMLElement>("[data-slot=trace-list-header]")!;
  vi.spyOn(device, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 250, 400, 330));
  vi.spyOn(list, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 600 - device.scrollTop, 400, 280));
  vi.spyOn(header, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 600 - device.scrollTop, 400, 28));
  vi.spyOn(row, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 785 - device.scrollTop, 400, 28));
  fireEvent.click(screen.getByRole("button", { name: "关闭详情" }));
  expect(row).toHaveFocus();
  expect(device.scrollTop).toBe(233);
  expect(row.getBoundingClientRect().bottom).toBe(580);
  expect(document.documentElement.scrollTop).toBe(0);
});

it("keeps keyboard-focused rows, timing markers and horizontal order markers visible below sticky headings", () => {
  const callbacks = new Map<number, FrameRequestCallback>();
  let next = 0;
  const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    callbacks.set(++next, callback);
    return next;
  });
  const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
    callbacks.delete(id);
  });
  try {
    render(
      <div className="conversation-trace-panel" data-testid="scroll" style={{ overflowY: "auto" }}>
        <div data-slot="trace-timeline-heading">sticky heading</div>
        <TraceWaterfall
          items={[tool]}
          executions={[execution]}
          pending={[]}
          steering={[]}
          activity={[{ sequence: 1, executionId: "e", kind: "input" }]}
        />
      </div>,
    );
    const outer = screen.getByTestId("scroll");
    const list = outer.querySelector<HTMLElement>("[data-slot=trace-event-list]")!;
    const listHeader = list.querySelector<HTMLElement>("[data-slot=trace-list-header]")!;
    const heading = outer.querySelector<HTMLElement>("[data-slot=trace-timeline-heading]")!;
    const row = screen.getByRole("button", { name: "第 1 轮 test command" });
    list.scrollTop = 80;
    outer.scrollTop = 60;
    vi.spyOn(outer, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 60, 400, 500));
    vi.spyOn(heading, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 60, 400, 60));
    vi.spyOn(list, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 160 - outer.scrollTop, 400, 280));
    vi.spyOn(listHeader, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(0, 160 - outer.scrollTop, 400, 30),
    );
    vi.spyOn(row, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(0, 250 - list.scrollTop - outer.scrollTop, 400, 28),
    );
    const focus = (target: HTMLElement) => {
      const matches = target.matches.bind(target);
      vi.spyOn(target, "matches").mockImplementation((selector) => selector === ":focus-visible" || matches(selector));
      act(() => target.focus());
      act(() => {
        const queued = [...callbacks.values()];
        callbacks.clear();
        queued.forEach((callback) => callback(0));
      });
    };
    focus(row);
    expect(list.scrollTop).toBe(60);
    expect(row.getBoundingClientRect().top).toBe(130);
    const point = screen.getByRole("button", { name: "定位第 1 轮 test command" });
    vi.spyOn(point, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 168 - outer.scrollTop, 24, 24));
    focus(point);
    expect(outer.scrollTop).toBe(48);
    expect(point.getBoundingClientRect().top).toBe(120);
    const order = outer.querySelector<HTMLElement>("[data-slot=timeline-order]")!;
    order.style.overflowX = "auto";
    order.scrollLeft = 100;
    const step = screen.getByRole("button", { name: "按顺序定位第 1 轮 用户输入" });
    vi.spyOn(order, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 140, 280, 32));
    vi.spyOn(step, "getBoundingClientRect").mockImplementation(() => new DOMRect(180 - order.scrollLeft, 140, 80, 28));
    focus(step);
    expect(order.scrollLeft).toBe(80);
    expect(step.getBoundingClientRect().left).toBe(100);
    expect(step).toHaveFocus();
    expect(step).toHaveAttribute("aria-pressed", "false");
    expect(document.documentElement.scrollTop).toBe(0);
  } finally {
    raf.mockRestore();
    cancel.mockRestore();
  }
});
