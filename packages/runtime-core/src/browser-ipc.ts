import type {
  BrowserControlRequest,
  BrowserControlReceipt,
  BrowserHumanRequest,
  BrowserHumanReceipt,
} from "./browser-contracts.js";
/** Private owned-process IPC only. These non-secret correlation IDs are never an authorization API. */
export const browserIpcVersion = 1;
export type BrowserIpcMethod = "grant" | "fence" | "finish" | "inspect" | "close" | "human" | "human-inspect";
export type BrowserIpcMessage =
  | { type: "cwb.browser.hello"; version: 1; runtimeInstanceId: string }
  | {
      type: "cwb.browser.ready";
      version: 1;
      runtimeInstanceId: string;
      hostInstanceId?: string;
      available: boolean;
      humanAvailable?: boolean;
    }
  | {
      type: "cwb.browser.request";
      version: 1;
      runtimeInstanceId: string;
      hostInstanceId: string;
      id: string;
      method: BrowserIpcMethod;
      request?: BrowserControlRequest | BrowserHumanRequest;
    }
  | {
      type: "cwb.browser.result";
      version: 1;
      runtimeInstanceId: string;
      hostInstanceId: string;
      id: string;
      ok: boolean;
      receipt?: BrowserControlReceipt | BrowserHumanReceipt;
    }
  | { type: "cwb.browser.disconnected"; version: 1; runtimeInstanceId: string; hostInstanceId: string };
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(value);
const keys = (value: Record<string, unknown>, allowed: string[]) =>
  Object.keys(value).every((key) => allowed.includes(key));
export function isBrowserControl(
  value: unknown,
  receipt = false,
): value is BrowserControlRequest & Partial<BrowserControlReceipt> {
  if (
    !record(value) ||
    !keys(value, [
      "id",
      "kind",
      "agentId",
      "owner",
      "hostInstanceId",
      "runtimeInstanceId",
      "generation",
      ...(receipt ? ["state"] : []),
    ])
  )
    return false;
  if (
    ![value.id, value.agentId, value.hostInstanceId, value.runtimeInstanceId].every(id) ||
    !["grant", "takeover", "release", "finish", "park"].includes(value.kind as string) ||
    (value.generation !== undefined && !id(value.generation))
  )
    return false;
  const owner = value.owner;
  return (
    record(owner) &&
    keys(owner, ["leaseId", "executionId", "conversationId", "attempt"]) &&
    [owner.leaseId, owner.executionId, owner.conversationId].every(id) &&
    Number.isSafeInteger(owner.attempt) &&
    (owner.attempt as number) > 0 &&
    (!receipt || ["applied", "not-applied", "unknown"].includes(value.state as string))
  );
}
export function isBrowserHuman(
  value: unknown,
  receipt = false,
): value is BrowserHumanRequest & Partial<BrowserHumanReceipt> {
  return (
    record(value) &&
    keys(value, [
      "id",
      "sessionId",
      "agentId",
      "kind",
      "expectedRevision",
      "hostInstanceId",
      "runtimeInstanceId",
      ...(receipt ? ["state"] : []),
    ]) &&
    [value.id, value.sessionId, value.agentId, value.hostInstanceId, value.runtimeInstanceId].every(id) &&
    ["open", "close"].includes(value.kind as string) &&
    Number.isSafeInteger(value.expectedRevision) &&
    (value.expectedRevision as number) >= 0 &&
    (!receipt || ["applied", "not-applied", "unknown"].includes(value.state as string))
  );
}
export function isBrowserIpc(value: unknown): value is BrowserIpcMessage {
  if (!record(value) || value.version !== 1 || !id(value.runtimeInstanceId)) return false;
  let size: number;
  try {
    size = JSON.stringify(value).length;
  } catch {
    return false;
  }
  if (size > 16384) return false;
  const common = ["type", "version", "runtimeInstanceId"];
  if (value.type === "cwb.browser.hello") return keys(value, common);
  if (value.type === "cwb.browser.ready")
    return (
      keys(value, [...common, "available", "hostInstanceId", "humanAvailable"]) &&
      typeof value.available === "boolean" &&
      (value.humanAvailable === undefined || (value.available && typeof value.humanAvailable === "boolean")) &&
      (value.available ? id(value.hostInstanceId) : value.hostInstanceId === undefined)
    );
  if (!id(value.hostInstanceId)) return false;
  common.push("hostInstanceId");
  if (value.type === "cwb.browser.disconnected") return keys(value, common);
  if (!id(value.id)) return false;
  common.push("id");
  if (value.type === "cwb.browser.result")
    return (
      keys(value, [...common, "ok", "receipt"]) &&
      typeof value.ok === "boolean" &&
      (value.receipt === undefined ||
        (value.ok && (isBrowserControl(value.receipt, true) || isBrowserHuman(value.receipt, true))))
    );
  if (value.type !== "cwb.browser.request" || !keys(value, [...common, "method", "request"])) return false;
  if (value.method === "close") return value.request === undefined;
  if (value.method === "human" || value.method === "human-inspect")
    return (
      isBrowserHuman(value.request) &&
      value.request.runtimeInstanceId === value.runtimeInstanceId &&
      value.request.hostInstanceId === value.hostInstanceId
    );
  if (!["grant", "fence", "finish", "inspect"].includes(value.method as string) || !isBrowserControl(value.request))
    return false;
  return (
    value.request.runtimeInstanceId === value.runtimeInstanceId &&
    value.request.hostInstanceId === value.hostInstanceId &&
    (value.method === "inspect" ||
      (value.method === "grant" && value.request.kind === "grant") ||
      (value.method === "finish" && value.request.kind === "finish") ||
      (value.method === "fence" && ["takeover", "release", "park"].includes(value.request.kind)))
  );
}
