import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { StoredExecution, StoredSteering } from "@cwb/runtime-core";
import { ConversationExchange } from "./exchange";
afterEach(cleanup);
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
  for (const [group, text] of [
    [user, execution.input],
    [assistant, execution.output!],
  ] as const) {
    const body = group.querySelector(".conversation-message-text")!;
    expect(body.textContent).toBe(text);
    expect(body).toHaveAttribute("tabindex", "0");
  }
  expect(screen.queryByText("historical/model")).toBeNull();
  expect(screen.queryByText("high")).toBeNull();
  expect(screen.queryByText("已完成")).toBeNull();
  fireEvent.contextMenu(screen.getByLabelText("第1轮助手消息", { selector: ".conversation-message-text" }));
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
    expect(
      view.container.querySelector(".conversation-assistant-message .conversation-message-text")?.textContent,
    ).toBe(execution.output);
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
