import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import type { StoredExecution, StoredSteering } from "@cwb/runtime-core";
import { ConversationExchange } from "./exchange";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const execution: StoredExecution = {
  id: "e",
  conversationId: "c",
  agentId: "a",
  input: "Original user\nsecond line",
  output: "Original assistant\nsecond line",
  attempts: 1,
  status: "completed",
  effectivePreferences: { preferencesRevision: 1, model: "historical/model", reasoningEffort: "high" },
  resolvedReasoningEffort: "high",
};
it("keeps precise multiline text and offers quoting from the message context menu", async () => {
  const quote = vi.fn();
  render(<ConversationExchange execution={execution} round={0} steering={[]} quote={quote} />);
  const user = screen.getByRole("group", { name: "第1轮用户消息" }),
    assistant = screen.getByRole("group", { name: "第1轮助手消息" });
  expect(user).toHaveAttribute("data-slot", "message");
  expect(user).toHaveAttribute("data-align", "end");
  expect(user.querySelector('[data-slot="bubble-content"]')).toBeInTheDocument();
  expect(assistant).toHaveAttribute("data-slot", "message");
  for (const [group, text] of [
    [user, execution.input],
    [assistant, execution.output!],
  ] as const) {
    const body = group.querySelector("[data-message-body]")!;
    if (group === user) expect(body.textContent).toBe(text);
    else {
      expect(body.querySelector("br")).toBeInTheDocument();
      for (const line of text.split("\n")) expect(body.textContent).toContain(line);
    }
    expect(body).toHaveAttribute("tabindex", "0");
  }
  expect(screen.queryByText("historical/model")).toBeNull();
  expect(screen.queryByText("high")).toBeNull();
  expect(screen.queryByText("已完成")).toBeNull();
  fireEvent.contextMenu(screen.getByLabelText("第1轮助手消息", { selector: "[data-message-body]" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "引用第1轮助手消息" }));
  expect(quote).toHaveBeenCalledWith(execution.output);
});
it.each(["queued", "running", "retrying", "failed", "unknown", "paused", "cancelled"] as const)(
  "keeps %s execution state discoverable beside partial content",
  (status) => {
    const view = render(
      <ConversationExchange
        execution={{ ...execution, status, error: "Visible recorded error" }}
        round={0}
        steering={[]}
        quote={vi.fn()}
      />,
    );
    expect(view.container.querySelector(`.execution-${status}`)).toBeVisible();
    expect(screen.getByText("Visible recorded error")).toBeVisible();
    const body = view.container.querySelector(".conversation-assistant-message [data-message-body]");
    for (const line of execution.output!.split("\n")) expect(body).toHaveTextContent(line);
  },
);
it("keeps unknown steering input and error visible without exposing routine model metadata", () => {
  const steering: StoredSteering = {
    id: "s",
    executionId: "e",
    conversationId: "c",
    attempt: 1,
    nativeThreadId: "thread",
    nativeTurnId: "turn",
    input: "Uncertain steering",
    state: "unknown",
    error: "Original steering error",
  };
  render(<ConversationExchange execution={execution} round={0} steering={[steering]} quote={vi.fn()} />);
  expect(screen.getByText("Uncertain steering")).toBeVisible();
  expect(screen.getByRole("group", { name: "第1轮追加消息" })).toHaveClass("conversation-user-message");
  expect(screen.getByText("追加结果未知，请勿自动重发")).toBeVisible();
  expect(screen.getByText("Original steering error")).toBeVisible();
});

it("renders safe Markdown and retains the original source for quoting", async () => {
  const output = "**重点**\n\n```ts\nconst page = 1;\n```\n\n<em>标签</em>";
  const quote = vi.fn();
  render(
    <ConversationExchange
      execution={{ ...execution, output }}
      agent={{ id: "a", name: "代码助理", engine: "codex" }}
      round={0}
      steering={[]}
      quote={quote}
    />,
  );
  const group = screen.getByRole("group", { name: "第1轮助手消息" });
  expect(within(group).getByText("代码助理")).toBeVisible();
  expect(group.querySelector("strong:last-child")?.textContent).toBe("代码助理");
  expect(within(group).getByText("重点").tagName).toBe("STRONG");
  expect(group.querySelector("pre > code")).toHaveTextContent("const page = 1;");
  expect(group.querySelector("em")).toBeNull();
  expect(within(group).getByText("<em>标签</em>")).toBeVisible();
  fireEvent.contextMenu(screen.getByLabelText("第1轮助手消息", { selector: "[data-message-body]" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "引用第1轮助手消息" }));
  expect(quote).toHaveBeenCalledWith(output);
});

it("copies only the fenced code or the selected message text through the existing native clipboard", async () => {
  const copyWorkbenchText = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal("workbench", { copyWorkbenchText });
  const output = "before\n\n```ts\nline one\n\nline three\n```\n\n| a | b |\n| --- | --- |\n| one | two |";
  const view = render(
    <ConversationExchange execution={{ ...execution, output }} round={0} steering={[]} quote={vi.fn()} />,
  );
  const code = view.container.querySelector('[data-slot="code-block-content"]')!;
  expect(code).toHaveAttribute("tabindex", "0");
  fireEvent.click(screen.getByRole("button", { name: "复制代码" }));
  await waitFor(() => expect(copyWorkbenchText).toHaveBeenCalledExactlyOnceWith("line one\n\nline three"));
  expect(await screen.findByRole("status")).toHaveTextContent("已复制代码");
  expect(screen.getByRole("table").closest(".markdown-table-wrap")).toHaveAttribute("tabindex", "0");

  const message = screen.getByLabelText("第1轮用户消息", { selector: "[data-message-body]" });
  const range = document.createRange();
  range.setStart(message.firstChild!, 0);
  range.setEnd(message.firstChild!, 8);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  try {
    fireEvent.contextMenu(message);
    fireEvent.click(await screen.findByRole("menuitem", { name: "复制第1轮用户消息" }));
    await waitFor(() => expect(copyWorkbenchText).toHaveBeenLastCalledWith("Original"));
    expect(copyWorkbenchText).toHaveBeenCalledTimes(2);
  } finally {
    selection.removeAllRanges();
  }
});
