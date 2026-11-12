/** Browser coordination is local to the execution device. No CDP URL or credential is a DTO. */
export interface BrowserOwner {
  readonly leaseId: string;
  readonly executionId: string;
  readonly conversationId: string;
  readonly attempt: number;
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
  readonly error?: string;
  readonly stopProof?: { readonly hostInstanceId: string; readonly runtimeInstanceId: string };
}
export interface BrowserControlRequest {
  readonly id: string;
  readonly kind: "grant" | "takeover" | "release";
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
  readonly available: boolean;
  readonly state: BrowserState;
  readonly operation?: BrowserOperation;
}
/** Trusted injection, later implemented only by the owned Electron parent IPC. */
export interface BrowserHostPort {
  readonly instanceId: string;
  grant(request: BrowserControlRequest): Promise<BrowserControlReceipt>;
  fence(request: BrowserControlRequest): Promise<BrowserControlReceipt>;
  inspect(request: BrowserControlRequest): Promise<BrowserControlReceipt>;
  close(): Promise<void>;
}
