import { expect, it } from "vitest";
import { isTracePage, isConversationTraceQuery } from "./trace-page.js";
const page = {
  conversationId: "c",
  after: 0,
  sequence: 5,
  snapshotSequence: 5,
  hasMore: false,
  limited: false,
  availability: "recorded",
  items: [
    {
      sequence: 3,
      item: {
        conversationId: "c",
        agentId: "a",
        executionId: "e",
        attempt: 1,
        nativeThreadId: "n",
        nativeTurnId: "t",
        itemId: "i",
        revision: 1,
        kind: "reasoning",
        state: "completed",
        text: "public",
        firstObservedAt: "2026-11-17T00:00:00.000Z",
        observedAt: "2026-11-17T00:00:00.000Z",
        truncatedFields: [],
      },
    },
  ],
};
it("validates fixed query identities, cursor bounds and strict public row shape", () => {
  expect(isTracePage(page)).toBe(true);
  expect(isConversationTraceQuery({ conversationId: "c", limit: 100, after: 3, through: 5 })).toBe(true);
  for (const query of [
    { conversationId: "../c" },
    { conversationId: "c", url: "/snapshot" },
    { conversationId: "c", after: 6, through: 5 },
    { conversationId: "c", limit: 101 },
  ])
    expect(isConversationTraceQuery(query)).toBe(false);
  for (const value of [
    { ...page, secret: "no" },
    { ...page, sequence: 6 },
    { ...page, hasMore: true },
    { ...page, items: [{ ...page.items[0], item: { ...page.items[0]!.item, conversationId: "other" } }] },
    { ...page, items: [{ ...page.items[0], item: { ...page.items[0]!.item, raw: {} } }] },
    { ...page, items: [{ ...page.items[0], item: { ...page.items[0]!.item, text: "🙂".repeat(9000) } }] },
  ])
    expect(isTracePage(value)).toBe(false);
});

it("requires a scoped execution and only accepts the public attempt context fields", () => {
  expect(isConversationTraceQuery({ conversationId: "c", contextAttempt: 1 })).toBe(false);
  expect(isConversationTraceQuery({ conversationId: "c", executionId: "e", contextAttempt: 0 })).toBe(false);
  expect(isConversationTraceQuery({ conversationId: "c", executionId: "e", contextAttempt: 2 })).toBe(true);
  const context = {
    attempt: 2,
    engine: "codex",
    applicationPrompt: true,
    limited: false,
    tools: [{ name: "read_file", source: "codex-mcp", server: "docs" }],
    baseInstructions: { text: "visible", truncated: false },
  };
  expect(isTracePage({ ...page, context })).toBe(false);
  expect(isTracePage({ ...page, executionId: "e", context })).toBe(true);
  expect(
    isTracePage({
      ...page,
      executionId: "e",
      context: {
        ...context,
        tools: [{ ...context.tools[0], inputSchema: {} }],
      },
    }),
  ).toBe(false);
  expect(isTracePage({ ...page, executionId: "e", context: { ...context, engine: "claude" } })).toBe(false);
});
