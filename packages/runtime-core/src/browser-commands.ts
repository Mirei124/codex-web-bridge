import type { BrowserHostPort, BrowserOwner } from "./browser-contracts.js";
export type BrowserCommand =
  | { kind: "tabs_list" }
  | { kind: "tabs_create"; url: string }
  | { kind: "tabs_select"; tabId: string }
  | { kind: "tabs_close"; tabId: string }
  | { kind: "snapshot" }
  | { kind: "navigate"; url: string }
  | { kind: "click"; ref: string; snapshotId: string }
  | { kind: "fill"; ref: string; snapshotId: string; text: string }
  | { kind: "press"; key: "Enter" | "Tab" | "Escape" | "Backspace" | "ArrowDown" | "ArrowUp" }
  | { kind: "scroll"; direction: "up" | "down"; pixels: number }
  | { kind: "screenshot" };
export const browserCommandKeys: Record<BrowserCommand["kind"], readonly string[]> = {
  tabs_list: ["kind"],
  tabs_create: ["kind", "url"],
  tabs_select: ["kind", "tabId"],
  tabs_close: ["kind", "tabId"],
  snapshot: ["kind"],
  navigate: ["kind", "url"],
  click: ["kind", "ref", "snapshotId"],
  fill: ["kind", "ref", "snapshotId", "text"],
  press: ["kind", "key"],
  scroll: ["kind", "direction", "pixels"],
  screenshot: ["kind"],
};
export function browserCommandUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 8192) throw Error("网页地址无效。");
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
    throw Error("仅支持无内嵌凭据的 HTTP/HTTPS 网页。");
  return url.href;
}
export function isBrowserCommand(value: unknown): value is BrowserCommand {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  if (typeof item.kind !== "string" || !Object.hasOwn(browserCommandKeys, item.kind)) return false;
  const allowed = browserCommandKeys[item.kind as BrowserCommand["kind"]];
  if (
    !allowed ||
    Object.keys(item).some((key) => !allowed.includes(key)) ||
    allowed.some((key) => !Object.hasOwn(item, key))
  )
    return false;
  if (item.kind === "tabs_select" || item.kind === "tabs_close")
    return typeof item.tabId === "string" && /^[0-9a-f-]{36}$/.test(item.tabId);
  if (item.kind === "tabs_list" || item.kind === "snapshot" || item.kind === "screenshot") return true;
  if (item.kind === "navigate" || item.kind === "tabs_create") {
    try {
      browserCommandUrl(item.url);
      return true;
    } catch {
      return false;
    }
  }
  if (item.kind === "click" || item.kind === "fill")
    return (
      typeof item.ref === "string" &&
      /^@e[1-9]\d{0,6}$/.test(item.ref) &&
      typeof item.snapshotId === "string" &&
      /^[0-9a-f-]{36}$/.test(item.snapshotId) &&
      (item.kind === "click" ||
        (typeof item.text === "string" &&
          item.text.length <= 32768 &&
          !item.text.includes("\0") &&
          !item.text.startsWith("-")))
    );
  if (item.kind === "press")
    return ["Enter", "Tab", "Escape", "Backspace", "ArrowDown", "ArrowUp"].includes(item.key as string);
  return (
    ["up", "down"].includes(item.direction as string) &&
    Number.isInteger(item.pixels) &&
    (item.pixels as number) >= 1 &&
    (item.pixels as number) <= 3000
  );
}
export function browserCommandMutates(command: BrowserCommand): boolean {
  return command.kind !== "snapshot" && command.kind !== "screenshot" && command.kind !== "tabs_list";
}
export function browserCommandChangesTab(command: BrowserCommand): boolean {
  return ["tabs_create", "tabs_select", "tabs_close"].includes(command.kind);
}
/** Trusted service-generated scope. Never accepted as model tool arguments. */
export interface BrowserCommandRequest {
  id: string;
  agentId: string;
  owner: BrowserOwner;
  hostInstanceId: string;
  runtimeInstanceId: string;
  generation: string;
  command: BrowserCommand;
}
export type BrowserCommandResult =
  { kind: "json"; data: unknown; snapshotId?: string } | { kind: "image"; mimeType: "image/png"; data: string };
export interface BrowserCommandReceipt {
  id: string;
  generation: string;
  state: "pending" | "applied" | "not-sent" | "unknown";
  result?: BrowserCommandResult;
  /** Confirmed selected-page identity after a tab command; request identity remains generation. */
  nextGeneration?: string;
}
export interface BrowserCommandHostPort extends BrowserHostPort {
  runCommand(request: BrowserCommandRequest): Promise<BrowserCommandReceipt>;
  inspectCommand(request: BrowserCommandRequest): Promise<BrowserCommandReceipt>;
}
/** Durable metadata only: no command arguments, fill text, page content or PNG belongs here. */
export interface BrowserCommandIntent {
  requestId: string;
  agentId: string;
  executionId: string;
  conversationId: string;
  attempt: number;
  leaseId: string;
  generation: string;
  hostInstanceId: string;
  runtimeInstanceId: string;
  kind: BrowserCommand["kind"];
  hash: string;
  state: "pending" | "sent" | "applied" | "not-sent" | "unknown";
  reviewRequired: boolean;
  reviewResolved: boolean;
  createdAt: string;
}
export interface BrowserReviewSummary {
  fingerprint: string;
  records: readonly Pick<BrowserCommandIntent, "requestId" | "executionId" | "attempt" | "kind" | "state">[];
  canAcknowledge: boolean;
}
export interface BrowserReviewConfirmation {
  requestId: string;
  agentId: string;
  fingerprint: string;
  state: "applied";
}
