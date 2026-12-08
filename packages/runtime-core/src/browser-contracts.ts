/** Browser coordination is local to the execution device. No CDP URL or credential is a DTO. */
export interface BrowserOwner {
  readonly leaseId: string;
  readonly executionId: string;
  readonly conversationId: string;
  readonly attempt: number;
}
export interface BrowserTakeoverRequest {
  readonly id: string;
  readonly agentId: string;
  readonly owner: BrowserOwner;
  readonly reason: string;
  readonly state: "pending" | "accepted" | "cancelled";
}
export interface BrowserState {
  readonly agentId: string;
  readonly revision: number;
  readonly phase: "idle" | "claiming" | "leased" | "fencing" | "human" | "fenced";
  readonly owner?: BrowserOwner;
  readonly hostInstanceId?: string;
  readonly runtimeInstanceId?: string;
  readonly generation?: string;
  readonly actionId?: string;
  readonly takeoverId?: string;
  readonly continuationId?: string;
  readonly error?: string;
  readonly stopProof?: { readonly hostInstanceId: string; readonly runtimeInstanceId: string };
}
export interface BrowserControlRequest {
  readonly id: string;
  readonly kind: "grant" | "takeover" | "release" | "finish" | "park";
  readonly agentId: string;
  readonly owner: BrowserOwner;
  readonly hostInstanceId: string;
  readonly runtimeInstanceId: string;
  readonly generation?: string;
}
export interface BrowserControlReceipt extends BrowserControlRequest {
  readonly state: "applied" | "not-applied" | "unknown";
}
export interface BrowserOperation {
  readonly request: BrowserControlRequest;
  readonly expectedRevision: number;
  readonly state: "pending" | "applied" | "not-applied" | "unknown";
  readonly receipt?: BrowserControlReceipt;
  readonly error?: string;
}
export interface BrowserSnapshot {
  readonly takeoverRequest?: BrowserTakeoverRequest;
  readonly takeoverAccess?: "ready" | "host-offline" | "host-replaced" | "previous-lease-stopped";
  readonly humanSession?: BrowserHumanSession;
  readonly humanReturnTarget?: BrowserReturnTarget;
  readonly humanHandoff?: BrowserHumanHandoff & {
    readonly state: "await-release" | "no-target" | "pending" | "queued";
  };
  readonly review?: import("./browser-commands.js").BrowserReviewSummary;
  readonly available: boolean;
  readonly state: BrowserState;
  readonly operation?: BrowserOperation;
  readonly continuation?: BrowserContinuation;
}
/** Trusted injection implemented by the owned Electron parent IPC; never registered over HTTP. */
export interface BrowserHostPort {
  readonly instanceId: string;
  /** A revoked host may prove shutdown only through its still-connected original trusted pipe. Not a stop proof. */
  readonly canCloseDisconnected?: boolean;
  onDisconnected?(listener: () => void): () => void;
  grant(request: BrowserControlRequest): Promise<BrowserControlReceipt>;
  fence(request: BrowserControlRequest): Promise<BrowserControlReceipt>;
  finish(request: BrowserControlRequest): Promise<BrowserControlReceipt>;
  inspect(request: BrowserControlRequest): Promise<BrowserControlReceipt>;
  /** Trusted local provider only; independent from execution leases. */
  human?(request: BrowserHumanRequest, inspect: boolean): Promise<BrowserHumanReceipt>;
  close(): Promise<void>;
}
/** No execution/conversation identity: manual browsing must never manufacture a lease. */
export interface BrowserHumanRequest {
  readonly id: string;
  readonly sessionId: string;
  readonly agentId: string;
  readonly kind: "open" | "close";
  readonly expectedRevision: number;
  readonly hostInstanceId: string;
  readonly runtimeInstanceId: string;
}
export interface BrowserHumanReceipt extends BrowserHumanRequest {
  readonly state: "applied" | "not-applied" | "unknown";
}
export interface BrowserReturnDetails {
  readonly note?: string;
  readonly position?: string;
}
export interface BrowserReturnTarget {
  readonly conversationId: string;
  readonly label: string;
}
export interface BrowserHumanReturnInput {
  readonly details?: BrowserReturnDetails;
  readonly targetConversationId?: string;
  readonly previousTarget?: boolean;
}
export function browserReturnPosition(input: string): string | undefined {
  try {
    const url = new URL(input);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return;
    const position = url.origin + url.pathname;
    if (position.length <= 2048) return position;
  } catch {}
}
export function isBrowserReturnDetails(value: unknown): value is BrowserReturnDetails {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { note, position } = value as BrowserReturnDetails;
  return (
    Object.keys(value).every((key) => key === "note" || key === "position") &&
    (note === undefined || (typeof note === "string" && note.length <= 1000)) &&
    (position === undefined || (typeof position === "string" && browserReturnPosition(position) === position))
  );
}
export const browserReturnInstruction =
  "人工接管已完成。从最后活动标签读取实际页面并核对原操作结果。不要重放原操作；结果仍不确定且重复可能有副作用时先询问。";

export interface BrowserHumanHandoff {
  readonly details?: BrowserReturnDetails;
  readonly executionId: string;
  readonly conversationId?: string;
  readonly groupDeliveryId?: string;
  readonly sourceDeliveryId?: string;
}
export interface BrowserHumanSession {
  readonly returnInputKey?: string;
  readonly handoff?: BrowserHumanHandoff;
  readonly id: string;
  readonly agentId: string;
  readonly revision: number;
  readonly browserRevision: number;
  readonly request: BrowserHumanRequest;
  readonly phase: "opening" | "human" | "closing" | "unknown" | "closed";
  readonly receipt?: BrowserHumanReceipt;
  readonly stopProof?: { readonly hostInstanceId: string; readonly runtimeInstanceId: string };
  readonly error?: string;
}
export interface BrowserFinishRequest {
  readonly id: string;
  readonly intentId: string;
  readonly takeoverId: string;
  readonly agentId: string;
  readonly expectedRevision: number;
  readonly returnInputKey?: string;
}
export interface BrowserContinuation {
  readonly details?: BrowserReturnDetails;
  readonly group?: {
    readonly groupId: string;
    readonly memberId: string;
    readonly deliveryId: string;
    readonly sourceDeliveryId: string;
    readonly rootDeliveryId: string;
    readonly triggerMessageId: string;
    readonly cutoffSequence: number;
  };
  readonly id: string;
  readonly takeoverId: string;
  readonly agentId: string;
  readonly owner: BrowserOwner;
  readonly executionId: string;
  readonly createdAt: string;
  readonly state:
    "await-host" | "pending" | "await-review" | "queued" | "suppressed-cancelled" | "completed" | "failed" | "unknown";
  readonly proof?:
    | { readonly kind: "host-finish"; readonly actionId: string }
    | { readonly kind: "host-stopped"; readonly hostInstanceId: string; readonly runtimeInstanceId: string };
  readonly hostActionId?: string;
  readonly shutdownDeferred?: boolean;
  readonly error?: string;
}
