import type { NativeToolCompletion } from "./native-contracts.js";
import type { RuntimeTraceUpdate, RuntimeTraceLimit } from "./trace-contracts.js";
import type { EngineConfigurationReference } from "./engine-configuration-contracts.js";
import type { ResourceVersion } from "./resource-contracts.js";
import type { Project } from "./project-contracts.js";
import type { Agent, Conversation, Execution, ExecutionStatus, RuntimeEvent } from "./contracts.js";

export const runtimeRequestBodyLimit = 1_100_000;

export interface StoredExecution extends Omit<Execution, "status"> {
  readonly humanMessage?: true;
  readonly cronSource?: { readonly planId: string; readonly runId: string; readonly kind?: "bash" };
  readonly origin?: {
    readonly kind: "browser-continuation";
    readonly intentId: string;
    readonly takeoverId: string;
    readonly sourceExecutionId: string;
    readonly sourceAttempt: number;
  };
  readonly status: ExecutionStatus | "unknown" | "paused";
  readonly attemptStartedAt?: string;
  readonly nativeTurnId?: string;
  readonly configuration?: EngineConfigurationReference;
  readonly effectivePreferences?: import("./execution-preferences.js").EffectiveExecutionPreferences;
  readonly resolvedReasoningEffort?: string;
  readonly resources?: readonly ResourceVersion[];
}
export interface StoredPendingRequest {
  readonly executionId: string;
  readonly conversationId: string;
  readonly requestId: string | number;
  readonly method: string;
  readonly kind?: "approval" | "input";
  readonly engine?: string;
  readonly params: unknown;
  readonly attempt?: number;
  readonly nativeTurnId?: string;
  readonly responseAccepted?: true;
  readonly responseIntent?: { readonly kind: "approval" | "input"; readonly decision?: string };
  readonly state: "pending" | "responding" | "submitted" | "resolved" | "unknown";
}
export interface StoredSteering {
  readonly id: string;
  readonly conversationId: string;
  readonly executionId: string;
  readonly attempt: number;
  readonly nativeThreadId: string;
  readonly nativeTurnId: string;
  readonly input: string;
  readonly state: "sending" | "accepted" | "rejected" | "unknown";
  readonly error?: string;
}
export type RuntimeServiceEvent = (
  | RuntimeEvent
  | RuntimeTraceUpdate
  | RuntimeTraceLimit
  | (NativeToolCompletion & { readonly type: "tool.completed"; readonly conversationId: string })
  | { readonly type: "steering.updated"; readonly conversationId: string; readonly steering: StoredSteering }
  | { readonly type: "agent.created"; readonly agent: Agent }
  | { readonly type: "agent.updated"; readonly agent: Agent }
  | { readonly type: "project.updated"; readonly project: Project }
  | { readonly type: "conversation.created"; readonly conversation: Conversation }
  | { readonly type: "conversation.updated"; readonly conversation: Conversation }
  | { readonly type: "conversation.read"; readonly conversationId: string; readonly through: number }
  | { readonly type: "execution.stored"; readonly conversationId: string; readonly execution: StoredExecution }
  | { readonly type: "request.updated"; readonly conversationId: string; readonly request: StoredPendingRequest }
  | {
      readonly type: "browser.takeover-request";
      readonly conversationId: string;
      readonly request: import("./browser-contracts.js").BrowserTakeoverRequest;
    }
  | { readonly type: "request.pending"; readonly conversationId: string; readonly request: StoredPendingRequest }
  | {
      readonly type: "request.resolved";
      readonly conversationId: string;
      readonly executionId: string;
      readonly requestId: string | number;
    }
) & { readonly messageActivity?: import("./conversation-reading.js").ConversationMessageActivity };
export interface RuntimeEventEnvelope {
  readonly sequence: number;
  readonly event: RuntimeServiceEvent;
}
/** Central routing for the rewrite protocol, independent of legacy bridge ServerEvent. */
export function runtimeServiceEventConversationId(event: RuntimeServiceEvent): string | undefined {
  if (event.type === "agent.created" || event.type === "agent.updated" || event.type === "project.updated")
    return undefined;
  if (event.type === "conversation.created" || event.type === "conversation.updated") return event.conversation.id;
  return event.conversationId;
}

export interface ServerIdentity {
  readonly protocolVersion: 1;
  readonly instanceId: string;
  readonly role: "primary" | "worker";
}
