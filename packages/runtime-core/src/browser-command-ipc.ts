import {
  browserCommandChangesTab,
  isBrowserCommand,
  type BrowserCommandReceipt,
  type BrowserCommandRequest,
} from "./browser-commands.js";
import { isBrowserControl } from "./browser-ipc.js";
/** Separate limits: this protocol never widens the small control/proof envelope. */
export const browserCommandLimits = {
  request: 128 * 1024,
  json: 3 * 1024 * 1024,
  png: 8 * 1024 * 1024,
  image: 12 * 1024 * 1024,
} as const;
export type BrowserCommandIpc =
  | {
      type: "cwb.browser.command.request";
      version: 1;
      id: string;
      runtimeInstanceId: string;
      hostInstanceId: string;
      method: "run" | "inspect";
      request: BrowserCommandRequest;
    }
  | {
      type: "cwb.browser.command.result";
      version: 1;
      id: string;
      runtimeInstanceId: string;
      hostInstanceId: string;
      ok: boolean;
      receipt?: BrowserCommandReceipt;
    };
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(value);
const keys = (value: Record<string, unknown>, allowed: string[], optional: string[] = []) =>
  Object.keys(value).every((key) => allowed.includes(key) || optional.includes(key)) &&
  allowed.every((key) => Object.hasOwn(value, key));
const size = (value: unknown, max: number) => {
  try {
    const serialized = JSON.stringify(value);
    return serialized.length <= max && new TextEncoder().encode(serialized).length <= max;
  } catch {
    return false;
  }
};
export function isBrowserCommandRequest(value: unknown): value is BrowserCommandRequest {
  if (
    !record(value) ||
    !keys(value, ["id", "agentId", "owner", "hostInstanceId", "runtimeInstanceId", "generation", "command"]) ||
    !id(value.generation) ||
    !isBrowserCommand(value.command)
  )
    return false;
  if (!record(value.owner) || !keys(value.owner, ["leaseId", "executionId", "conversationId", "attempt"])) return false;
  const { command: _command, generation: _generation, ...scope } = value;
  return isBrowserControl({ ...scope, kind: "grant" }) && size(value, browserCommandLimits.request);
}
export function validBrowserPng(data: unknown): data is string {
  if (
    typeof data !== "string" ||
    data.length > Math.ceil(browserCommandLimits.png / 3) * 4 ||
    data.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(data) ||
    !data.startsWith("iVBORw0KGg")
  )
    return false;
  const bytes = (data.length / 4) * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
  if (bytes < 8 || bytes > browserCommandLimits.png) return false;
  try {
    return atob(data.slice(0, 12)).slice(0, 8) === "\x89PNG\r\n\x1a\n";
  } catch {
    return false;
  }
}
function json(value: unknown, depth = 0): boolean {
  if (depth > 64) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item) => json(item, depth + 1));
  return record(value) && Object.values(value).every((item) => json(item, depth + 1));
}
export function isBrowserCommandReceipt(value: unknown): value is BrowserCommandReceipt {
  if (
    !record(value) ||
    !keys(value, ["id", "generation", "state"], ["result", "nextGeneration"]) ||
    !id(value.id) ||
    !id(value.generation) ||
    !["pending", "applied", "not-sent", "unknown"].includes(value.state as string)
  )
    return false;
  if (value.nextGeneration !== undefined && (!id(value.nextGeneration) || value.state !== "applied")) return false;
  if (value.state !== "applied") return value.result === undefined && size(value, 4096);
  const result = value.result;
  if (!record(result)) return false;
  if (result.kind === "image")
    return (
      keys(result, ["kind", "mimeType", "data"]) &&
      result.mimeType === "image/png" &&
      validBrowserPng(result.data) &&
      size(value, browserCommandLimits.image)
    );
  return (
    result.kind === "json" &&
    json(result.data) &&
    keys(result, ["kind", "data"], ["snapshotId"]) &&
    (result.snapshotId === undefined || id(result.snapshotId)) &&
    size(value, browserCommandLimits.json)
  );
}
export function isBrowserCommandIpc(value: unknown): value is BrowserCommandIpc {
  if (!record(value) || value.version !== 1 || ![value.id, value.runtimeInstanceId, value.hostInstanceId].every(id))
    return false;
  const common = ["type", "version", "id", "runtimeInstanceId", "hostInstanceId"];
  if (value.type === "cwb.browser.command.request")
    return (
      keys(value, [...common, "method", "request"]) &&
      ["run", "inspect"].includes(value.method as string) &&
      isBrowserCommandRequest(value.request) &&
      value.request.runtimeInstanceId === value.runtimeInstanceId &&
      value.request.hostInstanceId === value.hostInstanceId &&
      size(value, browserCommandLimits.request)
    );
  if (
    value.type !== "cwb.browser.command.result" ||
    !keys(value, [...common, "ok"], ["receipt"]) ||
    typeof value.ok !== "boolean"
  )
    return false;
  return value.ok ? isBrowserCommandReceipt(value.receipt) : value.receipt === undefined && size(value, 4096);
}

/** A structurally valid envelope still cannot substitute another operation's result shape. */
export function browserCommandReceiptMatches(request: BrowserCommandRequest, receipt: BrowserCommandReceipt): boolean {
  if (receipt.id !== request.id || receipt.generation !== request.generation) return false;
  if (receipt.state !== "applied") return receipt.nextGeneration === undefined;
  if (browserCommandChangesTab(request.command) !== (receipt.nextGeneration !== undefined)) return false;
  if (request.command.kind.startsWith("tabs_")) {
    if (receipt.result?.kind !== "json" || receipt.result.snapshotId !== undefined) return false;
    const tabs = receipt.result.data;
    return (
      Array.isArray(tabs) &&
      tabs.length >= 1 &&
      tabs.length <= 32 &&
      tabs.every(
        (tab) =>
          record(tab) &&
          keys(tab, ["id", "selected"]) &&
          typeof tab.id === "string" &&
          /^[0-9a-f-]{36}$/.test(tab.id) &&
          typeof tab.selected === "boolean",
      ) &&
      new Set(tabs.map((tab) => tab.id)).size === tabs.length &&
      tabs.filter((tab) => tab.selected).length === 1
    );
  }
  if (request.command.kind === "screenshot") return receipt.result?.kind === "image";
  if (receipt.result?.kind !== "json") return false;
  return request.command.kind === "snapshot"
    ? typeof receipt.result.snapshotId === "string" && /^[0-9a-f-]{36}$/.test(receipt.result.snapshotId)
    : receipt.result.snapshotId === undefined;
}
