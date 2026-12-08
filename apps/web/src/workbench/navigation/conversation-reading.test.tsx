import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { StoredPendingRequest } from "@cwb/runtime-core";
import { afterEach, expect, it, vi } from "vitest";
import { Workbench } from "../Workbench";
import { mockVisibleReplies, readingHistory } from "../features/messages/reading-test-fixture";
import { emptySnapshot, makeBridge } from "../test-bridge";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "#/welcome");
});

it("orders ordinary navigation by message activity and independently clears unread and pending badges", async () => {
  const pending: StoredPendingRequest = {
    executionId: "e",
    conversationId: "a",
    requestId: 1,
    method: "approval",
    state: "pending",
    params: {},
  };
  const primary = {
    ...emptySnapshot(),
    sequence: 3,
    agents: [{ id: "a", engine: "codex" }],
    conversations: [
      {
        id: "a",
        agentId: "a",
        cwd: "/one",
        title: "Alpha",
        reading: { activitySequence: 2, readSequence: 0, reply: { sequence: 2, executionId: "e" } },
      },
      { id: "b", agentId: "a", cwd: "/two", title: "Beta", reading: { activitySequence: 3, readSequence: 0 } },
    ],
    pending: [pending],
  };
  const { bridge, emit } = makeBridge(primary);
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  const alpha = await screen.findByRole("button", { name: "Alpha" });
  const beta = screen.getByRole("button", { name: "Beta" });
  const list = within(alpha.closest(".conversation-navigation")! as HTMLElement);
  const order = () => list.getAllByRole("button", { name: /Alpha|Beta/ });
  expect(order()).toEqual([beta, alpha]);
  expect(alpha).toHaveAccessibleDescription(/未读.*待处理/);
  act(() =>
    emit({ sequence: 4, event: { type: "execution.output", conversationId: "a", executionId: "e", text: "piece" } }),
  );
  expect(order()).toEqual([beta, alpha]);
  act(() => emit({ sequence: 5, event: { type: "conversation.read", conversationId: "a", through: 2 } }));
  expect(alpha).toHaveAccessibleDescription(/待处理/);
  expect(alpha).not.toHaveAccessibleDescription(/未读/);
  act(() =>
    emit({
      sequence: 6,
      event: {
        type: "execution.stored",
        conversationId: "a",
        execution: {
          id: "new",
          conversationId: "a",
          agentId: "a",
          input: "u",
          output: "new complete reply",
          attempts: 1,
          status: "completed",
        },
        messageActivity: { kind: "reply", executionId: "new" },
      },
    }),
  );
  expect(order()).toEqual([alpha, beta]);
  act(() => emit({ sequence: 7, event: { type: "conversation.read", conversationId: "a", through: 6 } }));
  act(() => emit({ sequence: 8, event: { type: "conversation.read", conversationId: "a", through: 2 } }));
  expect(alpha).not.toHaveAccessibleDescription(/未读/);
  expect(alpha).toHaveAccessibleDescription(/待处理/);
  act(() =>
    emit({ sequence: 9, event: { type: "request.resolved", conversationId: "a", executionId: "e", requestId: 1 } }),
  );
  expect(alpha).not.toHaveAccessibleDescription(/待处理/);
  const blocked = {
    id: "blocked",
    conversationId: "b",
    agentId: "a",
    input: "Waiting",
    attempts: 0,
    status: "configuration-blocked" as const,
  };
  act(() => emit({ sequence: 10, event: { type: "execution.stored", conversationId: "b", execution: blocked } }));
  expect(beta).toHaveAccessibleDescription(/待处理/);
  expect(beta).not.toHaveAccessibleDescription(/未读/);
  expect(order()).toEqual([alpha, beta]);
  act(() =>
    emit({
      sequence: 11,
      event: { type: "execution.stored", conversationId: "b", execution: { ...blocked, status: "queued" } },
    }),
  );
  expect(beta).not.toHaveAccessibleDescription(/待处理/);
  expect(bridge.markConversationRead).not.toHaveBeenCalled();
});

it("sends the exact seen primary reply through the normal Workbench and waits for server state to remove its badge", async () => {
  const showReply = mockVisibleReplies();
  const { bridge, emit } = makeBridge({
    ...emptySnapshot(),
    agents: [{ id: "a", engine: "codex" }],
    conversations: [
      {
        id: "c",
        agentId: "a",
        cwd: "/chat",
        title: "Chat",
        reading: { activitySequence: 2, readSequence: 0, reply: { sequence: 2, executionId: "c-round-1" } },
      },
    ],
    executions: readingHistory("c", "a", 1),
    sequence: 2,
  });
  render(<Workbench bridge={bridge} />);
  const item = await screen.findByRole("button", { name: "Chat" });
  fireEvent.click(item);
  await screen.findByRole("region", { name: "会话消息 · Chat · c" });
  act(() => showReply("c-round-1"));
  await waitFor(() =>
    expect(bridge.markConversationRead).toHaveBeenCalledExactlyOnceWith({ conversationId: "c", through: 2 }),
  );
  expect(item).toHaveAccessibleDescription(/未读/);
  act(() => emit({ sequence: 3, event: { type: "conversation.read", conversationId: "c", through: 2 } }));
  expect(item).not.toHaveAccessibleDescription(/未读/);
});
