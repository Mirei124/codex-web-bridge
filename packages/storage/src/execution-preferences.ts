import {
  inheritedExecutionPreferences,
  sameExecutionPreferencesIntent,
  validSaveExecutionPreferences,
  type Agent,
  type Conversation,
  type SaveAgentExecutionPreferences,
  type ExecutionPreferencesReceipt,
  type SaveConversationExecutionPreferences,
  type RuntimeEventEnvelope,
} from "@cwb/runtime-core";
import type { SqliteDatabase } from "./sqlite.js";
export class ExecutionPreferencesConflict extends Error {
  readonly statusCode = 409;
}
/** One transaction preserves the complete option pair, conversation event and original request proof. */
export class ExecutionPreferencesLedger {
  constructor(
    private readonly db: SqliteDatabase["db"],
    private readonly transaction: <T>(work: () => T) => T,
    private readonly conversation: (id: string) => Conversation | undefined,
    private readonly update: (value: Conversation) => RuntimeEventEnvelope,
    private readonly agent: (id: string) => Agent | undefined,
    private readonly updateAgent: (value: Agent) => RuntimeEventEnvelope,
    private readonly conversations: () => Conversation[],
  ) {
    db.exec(
      `CREATE TABLE IF NOT EXISTS runtime_execution_preferences_receipts(id TEXT PRIMARY KEY,conversation_id TEXT NOT NULL REFERENCES runtime_conversations(id),payload TEXT NOT NULL);`,
    );
    db.exec(
      `CREATE TABLE IF NOT EXISTS runtime_agent_execution_preferences_receipts(id TEXT PRIMARY KEY,agent_id TEXT NOT NULL REFERENCES runtime_agents(id),payload TEXT NOT NULL);`,
    );
  }
  receipt(id: string): ExecutionPreferencesReceipt | undefined {
    const row = this.db.prepare("SELECT payload FROM runtime_execution_preferences_receipts WHERE id=?").get(id) as
      { payload: string } | undefined;
    const agentRow =
      row ??
      (this.db.prepare("SELECT payload FROM runtime_agent_execution_preferences_receipts WHERE id=?").get(id) as
        { payload: string } | undefined);
    return agentRow ? JSON.parse(agentRow.payload) : undefined;
  }
  applyAgent(intent: SaveAgentExecutionPreferences): {
    receipt: ExecutionPreferencesReceipt;
    events: RuntimeEventEnvelope[];
  } {
    if (!validSaveExecutionPreferences(intent) || !("agentId" in intent))
      throw new TypeError("Invalid Agent preferences");
    return this.transaction(() => {
      const original = this.receipt(intent.id);
      if (original) {
        if (!sameExecutionPreferencesIntent(original.intent, intent))
          throw new ExecutionPreferencesConflict("原设置请求身份已被不同内容使用，请只读核对。");
        return { receipt: original, events: [] };
      }
      const agent = this.agent(intent.agentId);
      if (!agent || agent.archived) throw new ExecutionPreferencesConflict("Agent 已不可用。");
      const current = agent.executionPreferences ?? inheritedExecutionPreferences();
      if (current.revision !== intent.expectedRevision || current.revision >= Number.MAX_SAFE_INTEGER)
        throw new ExecutionPreferencesConflict("Agent 设置版本已改变，请重新核对。");
      const applied = { revision: current.revision + 1, model: intent.model, reasoningEffort: intent.reasoningEffort };
      const events = [this.updateAgent({ ...agent, executionPreferences: applied })];
      for (const conversation of this.conversations()) {
        if (conversation.agentId !== agent.id) continue;
        const previous = conversation.executionPreferences ?? inheritedExecutionPreferences();
        if (previous.revision >= Number.MAX_SAFE_INTEGER)
          throw new ExecutionPreferencesConflict("会话设置版本超出范围。");
        events.push(
          this.update({
            ...conversation,
            executionPreferences: { revision: previous.revision + 1, model: null, reasoningEffort: null },
          }),
        );
      }
      const receipt: ExecutionPreferencesReceipt = { state: "accepted", intent: { ...intent }, applied };
      this.db
        .prepare("INSERT INTO runtime_agent_execution_preferences_receipts(id,agent_id,payload) VALUES(?,?,?)")
        .run(intent.id, intent.agentId, JSON.stringify(receipt));
      return { receipt, events };
    });
  }
  apply(intent: SaveConversationExecutionPreferences): {
    receipt: ExecutionPreferencesReceipt;
    event?: RuntimeEventEnvelope;
  } {
    if (!validSaveExecutionPreferences(intent)) throw new TypeError("Invalid complete conversation preferences");
    return this.transaction(() => {
      const original = this.receipt(intent.id);
      if (original) {
        if (!sameExecutionPreferencesIntent(original.intent, intent))
          throw new ExecutionPreferencesConflict("原设置请求身份已被不同内容使用，请只读核对。");
        return { receipt: original };
      }
      const conversation = this.conversation(intent.conversationId);
      if (!conversation) throw new ExecutionPreferencesConflict("会话不存在。");
      const current = conversation.executionPreferences ?? inheritedExecutionPreferences();
      if (current.revision !== intent.expectedRevision || current.revision >= Number.MAX_SAFE_INTEGER)
        throw new ExecutionPreferencesConflict("会话设置版本已改变，请重新核对。");
      const receipt: ExecutionPreferencesReceipt = {
        state: "accepted",
        intent: { ...intent },
        applied: { revision: current.revision + 1, model: intent.model, reasoningEffort: intent.reasoningEffort },
      };
      const event = this.update({ ...conversation, executionPreferences: receipt.applied });
      this.db
        .prepare("INSERT INTO runtime_execution_preferences_receipts(id,conversation_id,payload) VALUES(?,?,?)")
        .run(intent.id, intent.conversationId, JSON.stringify(receipt));
      return { receipt, event };
    });
  }
}
