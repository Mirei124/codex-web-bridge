import type { EngineAdapter, EngineCapabilities } from "./contracts.js";

/** Host decisions describe a single request; persistent native permission changes are not implied. */
export type NativeApprovalDecision = "accept" | "decline" | "cancel";
export type NativePendingKind = "approval" | "input";
export type NativeUserAnswers = Record<string, string[]>;
export interface NativeRequestTarget {
  readonly attempt: number;
  readonly nativeTurnId: string;
}
/** Metadata only: never include tool names, arguments, output or file contents. */
export interface NativeToolCompletion extends NativeRequestTarget {
  readonly executionId: string;
  readonly nativeThreadId: string;
  readonly toolId: string;
  readonly toolKind: "command" | "file-change" | "mcp" | "dynamic" | "web-search" | "image-view" | "tool";
  readonly outcome: "completed" | "failed" | "unknown";
}
/** Server composition boundary, independent of any engine's RPC names or wire payloads. */
export interface NativeAdapter extends EngineAdapter {
  steerExecution?(executionId: string, attempt: number, nativeTurnId: string, text: string): Promise<void>;
  inspectTurn?(
    conversationId: string,
    cwd: string,
    nativeTurnId: string,
  ): Promise<{ status: string; output?: string } | undefined>;
  /** Optional pure preflight; validation failures must precede the durable response intent. */
  validateResponse?(
    executionId: string,
    requestId: string | number,
    response: NativeRequestTarget & { decision?: NativeApprovalDecision; answers?: NativeUserAnswers },
  ): void;
  respondApproval(
    executionId: string,
    requestId: string | number,
    decision: NativeApprovalDecision,
    target: NativeRequestTarget,
  ): Promise<void>;
  respondUserInput(
    executionId: string,
    requestId: string | number,
    answers: NativeUserAnswers,
    target: NativeRequestTarget,
  ): Promise<void>;
}

/** The adapter proves this action was refused before it could be accepted; transport uncertainty is a different error. */
export class NativeActionRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NativeActionRejected";
  }
}

export interface EngineAvailability {
  readonly id: string;
  readonly available: boolean;
  readonly capabilities: EngineCapabilities;
  readonly readOnlyReconciliation: boolean;
  readonly nativeSteering: boolean;
}
