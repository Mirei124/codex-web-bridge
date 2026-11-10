import { vi } from "vitest";
import type { DesktopBridge, DesktopState, RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { RuntimeEventEnvelope, StoredExecution, KnowledgeList } from "@cwb/runtime-core";
export const emptySnapshot = (): RuntimeSnapshot => ({
  healthy: true,
  closing: false,
  agents: [],
  conversations: [],
  executions: [],
  pending: [],
  steering: [],
  sequence: 0,
});
export function makeBridge(snapshot = emptySnapshot()) {
  const events = new Set<(event: RuntimeEventEnvelope) => void>();
  const states = new Set<(state: DesktopState) => void>();
  const bridge = {
    cronSnapshot: vi.fn(async (): ReturnType<DesktopBridge["cronSnapshot"]> => ({
      timezone: "Asia/Shanghai",
      ready: true,
      plans: [],
      runs: [],
    })),
    createCronPlan: vi.fn(
      async (_input: Parameters<DesktopBridge["createCronPlan"]>[0]): ReturnType<DesktopBridge["createCronPlan"]> => {
        throw new Error("not configured");
      },
    ),
    editCronPlan: vi.fn(async () => {
      throw new Error("not configured");
    }),
    enableCronPlan: vi.fn(async () => {
      throw new Error("not configured");
    }),
    runCronPlan: vi.fn(
      async (_input: Parameters<DesktopBridge["runCronPlan"]>[0]): ReturnType<DesktopBridge["runCronPlan"]> => {
        throw new Error("not configured");
      },
    ),
    cancelCronPending: vi.fn(async () => {}),
    deleteCronPlan: vi.fn(async () => {}),
    state: vi.fn(async (): Promise<DesktopState> => ({ status: "ready" })),
    snapshot: vi.fn(async () => snapshot),
    chooseDirectory: vi.fn(async (): Promise<string | undefined> => "/tmp/chosen"),
    knowledgeList: vi.fn(
      async (input?: { query?: string; offset?: number; limit?: number }): Promise<KnowledgeList> => ({
        root: "/data/knowledge",
        query: input?.query ?? "",
        documents: [],
        diagnostics: [],
        total: 0,
        matched: 0,
        offset: input?.offset ?? 0,
        limit: input?.limit ?? 50,
        hasMore: false,
      }),
    ),
    knowledgeDocument: vi.fn(async (id: string) => ({
      id,
      title: "文档",
      text: "# 文档",
      hash: "a".repeat(64),
      path: `/data/knowledge/${id}.md`,
    })),
    createKnowledgeDocument: vi.fn(async (input) => ({
      ...input,
      title: "文档",
      hash: "a".repeat(64),
      path: `/data/knowledge/${input.id}.md`,
    })),
    saveKnowledgeDocument: vi.fn(async (input) => ({
      ...input,
      title: "文档",
      hash: "b".repeat(64),
      path: `/data/knowledge/${input.id}.md`,
    })),
    agentDocuments: vi.fn(async (agentId: string) => ({
      agentId,
      prompt: { field: "prompt" as const, text: "", hash: "a".repeat(64) },
      memory: { field: "memory" as const, text: "", hash: "b".repeat(64) },
      paths: { prompt: `/data/agents/${agentId}/prompt.md`, memory: `/data/agents/${agentId}/memory.md` },
      writes: [],
    })),
    saveAgentDocument: vi.fn(async (input) => ({ field: input.field, text: input.text, hash: "c".repeat(64) })),
    createAgent: vi.fn(async (input) => input),
    createConversation: vi.fn(async (input) => input),
    changeDirectory: vi.fn(async (input) => ({ id: input.conversationId, agentId: "a", cwd: input.cwd })),
    sendMessage: vi.fn(async (input) => ({ ...input, agentId: "a", status: "queued", attempts: 0 }) as StoredExecution),
    steerMessage: vi.fn(async (input) => ({ ...input, nativeThreadId: "n", state: "accepted" as const })),
    cancelExecution: vi.fn(
      async (id: string) =>
        ({ id, conversationId: "c", agentId: "a", input: "", status: "cancelled", attempts: 1 }) as StoredExecution,
    ),
    reconcileExecution: vi.fn(
      async (id: string) =>
        ({ id, conversationId: "c", agentId: "a", input: "", status: "unknown", attempts: 1 }) as StoredExecution,
    ),
    respond: vi.fn(async () => {}),
    requestQuit: vi.fn(async () => {}),
    onRuntimeEvent: vi.fn((listener: (event: RuntimeEventEnvelope) => void) => {
      events.add(listener);
      return () => {
        events.delete(listener);
      };
    }),
    onState: vi.fn((listener: (state: DesktopState) => void) => {
      states.add(listener);
      return () => {
        states.delete(listener);
      };
    }),
  } satisfies DesktopBridge;
  return {
    bridge,
    events,
    states,
    emit: (event: RuntimeEventEnvelope) => {
      for (const listener of events) listener(event);
    },
  };
}
export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((ok) => {
    resolve = ok;
  });
  return { promise, resolve };
}
export const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
