import type { StoredPendingRequest } from "@cwb/runtime-core";

export interface PendingLocation {
  readonly source: string;
  readonly conversationId: string;
}
export interface PendingFocus extends PendingLocation {
  readonly key: string;
}

export const primaryPendingSource = (instanceId: string) => JSON.stringify(["primary", instanceId]);
export const workerPendingSource = (primaryId: string, hostId: string, instanceId: string) =>
  JSON.stringify(["worker", primaryId, hostId, instanceId]);
export const requestKey = (request: StoredPendingRequest) =>
  JSON.stringify(["request", request.executionId, request.attempt, request.nativeTurnId, request.requestId]);
export const conflictKey = (executionId: string) => JSON.stringify(["configuration", executionId]);

export const takeoverKey = (leaseId: string, id: string) => JSON.stringify(["takeover", leaseId, id]);
