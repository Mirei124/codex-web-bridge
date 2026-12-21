import {
  inheritedExecutionPreferences,
  validConversationModelId,
  sameExecutionPreferencesIntent,
  validExecutionPreferences,
  validSaveExecutionPreferences,
  type Conversation,
  type ConversationExecutionPreferences,
  type ExecutionPreferences,
  type ExecutionPreferencesReceipt,
  type ExecutionPreferencesReceiptReply,
  type RuntimeEventEnvelope,
  type SaveExecutionPreferences,
  type SaveAgentExecutionPreferences,
} from "@cwb/runtime-core";
import { ExecutionPreferencesConflict, type RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeServiceError } from "../service-errors.js";
export function validateExecutionPreferences(engine: string, value: unknown): asserts value is ExecutionPreferences {
  if (!validExecutionPreferences(value)) throw new RuntimeServiceError("会话模型/推理设置必须为完整有效组合。", 400);
  if (value.model !== null && !validConversationModelId(engine, value.model))
    throw new RuntimeServiceError("模型 ID 格式不受当前引擎支持。", 422);
  if (engine === "claude" && value.reasoningEffort !== null)
    throw new RuntimeServiceError("Claude 推理等级尚未验证，当前仅支持会话模型设置。", 422);
}
export class ConversationExecutionPreferencesService {
  constructor(
    private readonly options: {
      store: RuntimeStorage;
      assertWritable(): void;
      storageFailure(error: unknown): never;
      projectConversation(value: Conversation): Conversation;
      publish(work: () => RuntimeEventEnvelope | undefined): void;
      project(conversationId: string, value: ConversationExecutionPreferences): void;
    },
  ) {}
  private conversation(id: string) {
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(id))
      throw new RuntimeServiceError("会话身份无效。", 400);
    const value = this.options.store.conversations().find((c) => c.id === id);
    if (!value) throw new RuntimeServiceError("会话不存在。", 404);
    if (this.options.projectConversation(value).purpose)
      throw new RuntimeServiceError("群专用会话不接受普通会话设置。", 409);
    return value;
  }
  read(id: string): ConversationExecutionPreferences {
    return this.conversation(id).executionPreferences ?? inheritedExecutionPreferences();
  }
  receipt(id: string): ExecutionPreferencesReceiptReply {
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(id))
      throw new RuntimeServiceError("设置请求身份无效。", 400);
    return this.options.store.executionPreferences.receipt(id) ?? { state: "not_found" };
  }
  save(input: SaveExecutionPreferences): ExecutionPreferencesReceipt {
    this.options.assertWritable();
    if (!validSaveExecutionPreferences(input)) throw new RuntimeServiceError("会话设置请求包含无效或不支持字段。", 400);
    if ("agentId" in input) return this.saveAgent(input);
    const conversation = this.conversation(input.conversationId);
    const original = this.options.store.executionPreferences.receipt(input.id);
    if (original) {
      if (!sameExecutionPreferencesIntent(original.intent, input))
        throw new RuntimeServiceError("原设置请求身份对应不同内容，请只读核对。", 409);
      return original;
    }
    const engine = this.options.store.agents().find((a) => a.id === conversation.agentId)?.engine;
    validateExecutionPreferences(engine ?? "", { model: input.model, reasoningEffort: input.reasoningEffort });
    const current = conversation.executionPreferences ?? inheritedExecutionPreferences();
    if (current.revision !== input.expectedRevision || current.revision >= Number.MAX_SAFE_INTEGER)
      throw new RuntimeServiceError("会话设置已改变，请读取当前值后比较。", 409);
    let applied: ReturnType<RuntimeStorage["executionPreferences"]["apply"]>;
    try {
      applied = this.options.store.executionPreferences.apply(input);
    } catch (error) {
      if (error instanceof ExecutionPreferencesConflict) throw new RuntimeServiceError(error.message, 409);
      return this.options.storageFailure(error);
    }
    this.options.publish(() => {
      this.options.project(conversation.id, applied.receipt.applied);
      return applied.event;
    });
    return applied.receipt;
  }
  private saveAgent(input: SaveAgentExecutionPreferences): ExecutionPreferencesReceipt {
    const original = this.options.store.executionPreferences.receipt(input.id);
    if (original) {
      if (!sameExecutionPreferencesIntent(original.intent, input))
        throw new RuntimeServiceError("原设置请求身份对应不同内容，请只读核对。", 409);
      return original;
    }
    const agent = this.options.store.agents().find((a) => a.id === input.agentId);
    if (!agent || agent.archived) throw new RuntimeServiceError("Agent 已不可用。", 409);
    validateExecutionPreferences(agent.engine, { model: input.model, reasoningEffort: input.reasoningEffort });
    let result: ReturnType<RuntimeStorage["executionPreferences"]["applyAgent"]>;
    try {
      result = this.options.store.executionPreferences.applyAgent(input);
    } catch (error) {
      if (error instanceof ExecutionPreferencesConflict) throw new RuntimeServiceError(error.message, 409);
      return this.options.storageFailure(error);
    }
    for (const event of result.events)
      this.options.publish(() => {
        if (event.event.type === "conversation.updated" && event.event.conversation.executionPreferences)
          this.options.project(event.event.conversation.id, event.event.conversation.executionPreferences);
        return event;
      });
    return result.receipt;
  }
}
