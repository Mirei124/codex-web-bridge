import { describe, expect, it } from "vitest";
import { runtimeServiceEventConversationId, type RuntimeServiceEvent } from "./service-contracts.js";
const execution = { id: "e", conversationId: "c", agentId: "a", input: "x", status: "queued", attempts: 0 } as const;
const pending = {
  executionId: "e",
  conversationId: "c",
  requestId: 1,
  method: "approval",
  params: {},
  state: "pending",
} as const;
describe("rewrite event routing", () => {
  it("routes every service event variant through one helper", () => {
    const cases: Array<[RuntimeServiceEvent, string | undefined]> = [
      [{ type: "trace.updated", conversationId: "c", executionId: "e", attempt: 1, itemId: "i", revision: 1 }, "c"],
      [{ type: "trace.limited", conversationId: "c", executionId: "e", attempt: 1 }, "c"],
      [
        {
          type: "tool.completed",
          conversationId: "c",
          executionId: "e",
          attempt: 1,
          nativeThreadId: "session",
          nativeTurnId: "turn",
          toolId: "tool",
          toolKind: "command",
          outcome: "failed",
        },
        "c",
      ],
      [{ type: "agent.created", agent: { id: "a", engine: "codex" } }, undefined],
      [
        { type: "project.updated", project: { id: "p", name: "Project", cwd: "/tmp", archived: false, revision: 1 } },
        undefined,
      ],
      [{ type: "conversation.created", conversation: { id: "c", agentId: "a", cwd: "/tmp" } }, "c"],
      [{ type: "conversation.updated", conversation: { id: "c", agentId: "a", cwd: "/new" } }, "c"],
      [
        {
          type: "steering.updated",
          conversationId: "c",
          steering: {
            id: "s",
            conversationId: "c",
            executionId: "e",
            attempt: 1,
            nativeThreadId: "n",
            nativeTurnId: "t",
            input: "x",
            state: "sending",
          },
        },
        "c",
      ],
      [{ type: "execution.updated", conversationId: "c", execution }, "c"],
      [{ type: "execution.stored", conversationId: "c", execution }, "c"],
      [{ type: "execution.output", conversationId: "c", executionId: "e", text: "hello" }, "c"],
      [{ type: "conversation.read", conversationId: "c", through: 3 }, "c"],
      [{ type: "request.pending", conversationId: "c", request: pending }, "c"],
      [{ type: "request.updated", conversationId: "c", request: { ...pending, state: "unknown" } }, "c"],
      [{ type: "request.resolved", conversationId: "c", executionId: "e", requestId: 1 }, "c"],
    ];
    for (const [event, id] of cases) expect(runtimeServiceEventConversationId(event)).toBe(id);
  });
});
