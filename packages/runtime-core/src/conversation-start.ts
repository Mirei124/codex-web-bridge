import type { Conversation } from "./contracts.js";
import type { StoredExecution } from "./service-contracts.js";
export interface ConversationStartInput {
  id: string;
  conversationId: string;
  executionId: string;
  agentId?: string;
  projectId?: string;
  cwd?: string;
  preferencesRevision?: number;
  initialExecutionPreferences?: import("./execution-preferences.js").ExecutionPreferences;
  input: string;
}
export interface ConversationStartRecord {
  request: Omit<ConversationStartInput, "input">;
  resolved: Pick<Conversation, "id" | "agentId" | "cwd" | "projectId" | "title" | "executionPreferences">;
}
export type ConversationStartReceipt =
  | { state: "not_found" }
  | {
      state: "accepted";
      intent: ConversationStartInput;
      resolved: ConversationStartRecord["resolved"];
      conversation: Conversation;
      execution: StoredExecution;
    };
export interface ConversationTitleInput {
  conversationId: string;
  expectedRevision: number;
  title: string;
}
