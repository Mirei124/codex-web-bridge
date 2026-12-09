import {
  sharedKnowledgeChoice,
  sharedKnowledgeMethod,
  type KnowledgeProposal,
  type RuntimeEventEnvelope,
  type StoredExecution,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeServiceError } from "../service-errors.js";
import { contentHash } from "../markdown-files.js";
import type { KnowledgeService } from "../knowledge-service.js";
import { canWriteKnowledgeFromMessage } from "./authorization.js";
import { KnowledgeToolError } from "./agent-search.js";
import type { SharedKnowledgeProposal } from "./agent-write.js";

interface Options {
  store: RuntimeStorage;
  knowledge: KnowledgeService;
  commit(operation: () => RuntimeEventEnvelope | undefined): void;
  safe(executionId: string, value: unknown): unknown;
}

export class KnowledgeProposals {
  constructor(private readonly options: Options) {}

  private get ledger() {
    return this.options.store.knowledgeHistory;
  }

  create(execution: StoredExecution, input: SharedKnowledgeProposal) {
    const existing = this.ledger.conversationProposal(execution.conversationId, input.requestId);
    if (existing) {
      if (
        existing.executionId !== execution.id ||
        existing.attempt !== execution.attempts ||
        existing.expectedVersion !== input.expectedVersion ||
        existing.projectId !== input.projectId ||
        existing.key !== input.key ||
        existing.path !== input.path ||
        existing.copyPath !== input.copyPath ||
        existing.textHash !== contentHash(input.text)
      )
        throw new KnowledgeToolError("原确认请求已绑定其他内容或执行尝试。");
      return this.status(execution, input.requestId);
    }
    if (!execution.nativeTurnId) throw new KnowledgeToolError("原生回合尚未确认，请稍后再发起知识库确认。");
    const proposal: KnowledgeProposal = {
      ...input,
      textHash: contentHash(input.text),
      executionId: execution.id,
      conversationId: execution.conversationId,
      agentId: execution.agentId,
      attempt: execution.attempts,
      nativeTurnId: execution.nativeTurnId,
      state: "pending",
    };
    this.options.commit(() =>
      this.options.store.knowledgeTransaction(() => {
        this.ledger.saveProposal(proposal);
        return this.options.store.savePending({
          executionId: execution.id,
          conversationId: execution.conversationId,
          attempt: proposal.attempt,
          nativeTurnId: proposal.nativeTurnId,
          requestId: this.pendingId(proposal.requestId),
          method: sharedKnowledgeMethod,
          kind: "input",
          params: {
            ...(this.options.safe(execution.id, {
              path: `${proposal.path}.md`,
              reason: `此次修改来自项目 ${this.options.store.projects.get(proposal.projectId)?.name ?? proposal.projectId}。共享原文的其他使用范围也会看到修改。项目专用文档拟保存至 ${proposal.copyPath}.md。`,
              changes: {
                拟写入内容: proposal.text.slice(0, 4000),
                ...(proposal.text.length > 4000 ? { 预览: "正文预览已截断" } : {}),
              },
            }) as object),
            toolName: "知识库共享原文修改",
            questions: [
              {
                id: "choice",
                question: "请选择这次知识库更新的范围",
                options: Object.values(sharedKnowledgeChoice).map((label) => ({ label })),
              },
            ],
          },
        });
      }),
    );
    return this.status(execution, input.requestId);
  }

  status(execution: StoredExecution, requestId: string) {
    const proposal = this.ledger.conversationProposal(execution.conversationId, requestId);
    if (!proposal || proposal.agentId !== execution.agentId) return { requestId, state: "not_found" };
    return { requestId, state: proposal.state === "applying" ? "unknown" : proposal.state, ...(proposal.output ?? {}) };
  }

  matches(requestId: string | number): requestId is string {
    return typeof requestId === "string" && requestId.startsWith("knowledge-proposal-");
  }

  respond(
    executionId: string,
    pendingId: string,
    input: { attempt: number; nativeTurnId: string; answers?: Record<string, string[]>; decision?: string },
  ) {
    const requestId = pendingId.slice("knowledge-proposal-".length);
    const proposal = this.ledger.proposal(executionId, requestId);
    const execution = this.options.store.execution(executionId);
    if (
      !proposal ||
      !execution ||
      !canWriteKnowledgeFromMessage(this.options.store, execution) ||
      proposal.attempt !== input.attempt ||
      proposal.nativeTurnId !== input.nativeTurnId ||
      execution.attempts !== proposal.attempt ||
      execution.nativeTurnId !== proposal.nativeTurnId
    )
      throw new RuntimeServiceError("原知识库确认请求已失效。", 409);

    const choice = Object.values(sharedKnowledgeChoice).find((allowed) => allowed === input.answers?.choice?.[0]);
    if (
      input.decision ||
      Object.keys(input.answers ?? {}).length !== 1 ||
      input.answers?.choice?.length !== 1 ||
      !choice
    )
      throw new RuntimeServiceError("请选择共享原文、项目专用文档或拒绝。", 400);
    if (proposal.state === "applied" || proposal.state === "declined") {
      if (proposal.choice === choice) return;
      throw new RuntimeServiceError("原请求已有不同的答复。", 409);
    }
    const pending = this.options.store
      .pending()
      .find((value) => value.executionId === executionId && value.requestId === pendingId);
    if (proposal.state !== "pending" || pending?.method !== sharedKnowledgeMethod || pending.state !== "pending")
      throw new RuntimeServiceError("原确认结果需核对，请勿重复提交。", 409);
    if (choice === sharedKnowledgeChoice.reject) {
      this.finish({ ...proposal, choice, state: "declined", text: "" });
      return;
    }
    const conversation = this.options.store.conversation(proposal.conversationId);
    if (
      !conversation ||
      conversation.agentId !== proposal.agentId ||
      conversation.projectId !== proposal.projectId ||
      !["running", "completed"].includes(execution.status)
    ) {
      this.finish({ ...proposal, state: "conflict", text: "" });
      throw new RuntimeServiceError("原会话的项目或执行状态已变化，请重新发起知识库操作。", 409);
    }
    let current;
    try {
      current = this.options.knowledge.read(proposal.path);
    } catch (error) {
      if (!(error instanceof RuntimeServiceError) || error.statusCode >= 500) throw error;
    }
    if (!current || current.historyKey !== proposal.key || current.version !== proposal.expectedVersion) {
      this.finish({ ...proposal, state: "conflict", text: "" });
      throw new RuntimeServiceError("共享原文已有新版本。请重新读取后发起新的确认。", 409);
    }
    this.options.commit(() =>
      this.options.store.knowledgeTransaction(() => {
        this.ledger.saveProposal({ ...proposal, choice, state: "applying" });
        return this.options.store.transitionPending(executionId, pendingId, ["pending", "unknown"], "responding");
      }),
    );
    try {
      const writer = { actor: "agent" as const, agentId: proposal.agentId };
      const document =
        choice === sharedKnowledgeChoice.shared
          ? this.options.knowledge.save(current.id, current.hash, proposal.text, writer)
          : this.options.knowledge.create(proposal.copyPath, proposal.text, writer, proposal.projectId);
      this.finish({
        ...proposal,
        text: "",
        state: "applied",
        choice,
        output: { path: `${document.id}.md`, version: document.version },
      });
    } catch (error) {
      if (error instanceof RuntimeServiceError && error.statusCode < 500) {
        this.finish({ ...proposal, state: "conflict", text: "" });
        throw error;
      }
      this.options.commit(() =>
        this.options.store.knowledgeTransaction(() => {
          this.ledger.saveProposal({ ...proposal, state: "unknown", text: "" });
          return this.options.store.transitionPending(executionId, pendingId, ["responding"], "unknown");
        }),
      );
      throw new RuntimeServiceError("知识库写入结果未确认，请核对文档版本。", 502);
    }
  }

  private pendingId(requestId: string) {
    return `knowledge-proposal-${requestId}`;
  }

  private finish(proposal: KnowledgeProposal) {
    this.options.commit(() =>
      this.options.store.knowledgeTransaction(() => {
        this.ledger.saveProposal(proposal);
        return this.options.store.resolvePending(proposal.executionId, this.pendingId(proposal.requestId));
      }),
    );
  }
}
