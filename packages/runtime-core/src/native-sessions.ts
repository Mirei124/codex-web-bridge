import { conversationImageByteLimit } from "./conversation-images.js";
export type NativeSessionEngine = "codex" | "claude";

/** Stable database owner and an opaque native environment label, never credentials or environment values. */
export interface NativeSessionSource {
  readonly deviceId: string;
  readonly engine: NativeSessionEngine;
  readonly environmentId: string;
}

/** A top-level session reported by discovery on the current execution device. */
export interface DiscoveredNativeSession extends NativeSessionSource {
  readonly instanceId: string;
  readonly nativeId: string;
  readonly cwd: string;
  readonly kind: "top-level";
}

export interface NativeSessionAssociation extends NativeSessionSource {
  readonly id: string;
  readonly nativeId: string;
  readonly cwd: string;
  readonly projectId: string | null;
  readonly revision: number;
}

export interface NativeSessionMutation {
  readonly requestId: string;
  readonly source: NativeSessionSource;
  readonly associationId: string;
  readonly expectedRevision: number;
}

/** Historical receipt only. Read the current association separately. */
export interface NativeSessionReceipt {
  readonly requestId: string;
  readonly kind: "associate" | "move" | "remove";
  readonly associationId: string;
  readonly revision: number;
}

export interface NativeHistorySummary {
  readonly nativeId: string;
  readonly cwd: string;
  readonly title: string;
  readonly firstPrompt: string;
  readonly updatedAt?: number;
  readonly provider?: string;
  readonly archived: boolean;
}
export type NativeHistoryItem =
  | {
      readonly kind: "user" | "assistant";
      readonly text: string;
      readonly hasImage?: true;
      readonly embeddedImages?: readonly string[];
      readonly truncated?: true;
    }
  | { readonly kind: "tool"; readonly tool: string; readonly status?: string };
export interface NativeHistoryTurn {
  readonly items: readonly NativeHistoryItem[];
}
export interface NativeHistoryPage {
  readonly entries: readonly NativeHistorySummary[];
  readonly nextCursor?: string;
}
export interface NativeModelPreferences {
  readonly model?: string;
  readonly effort?: string;
  readonly provider?: string;
}

export type NativeCodexApproval = "untrusted" | "on-failure" | "on-request" | "never";
export type NativeCodexSandbox = "readOnly" | "workspaceWrite" | "dangerFullAccess" | "externalSandbox";
export type NativeClaudePermission = "default" | "acceptEdits" | "bypassPermissions" | "plan" | "dontAsk" | "auto";

export interface NativeCodexSettings extends NativeModelPreferences {
  readonly approvalPolicy?: NativeCodexApproval;
  readonly sandbox?: NativeCodexSandbox;
}

export interface NativeSessionPreferenceSnapshot {
  readonly defaults?: NativeModelPreferences;
  readonly session?: NativeCodexSettings;
  readonly endpointFingerprint?: string;
}

export const nativePreferenceName = (value: unknown): string | undefined =>
  typeof value === "string" &&
  /^[A-Za-z0-9/][A-Za-z0-9._:/@\[\]-]{0,149}$/.test(value) &&
  !value.includes("://") &&
  !/:[^/]*@/.test(value)
    ? value
    : undefined;

export const nativeProviderName = (value: unknown): string | undefined =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(value) ? value : undefined;

export const nativeCodexApproval = (value: unknown): NativeCodexApproval | undefined =>
  value === "untrusted" || value === "on-failure" || value === "on-request" || value === "never" ? value : undefined;
export const nativeCodexSandbox = (value: unknown): NativeCodexSandbox | undefined =>
  value === "readOnly" || value === "workspaceWrite" || value === "dangerFullAccess" || value === "externalSandbox"
    ? value
    : undefined;
export const nativeClaudePermission = (value: unknown): NativeClaudePermission | undefined =>
  value === "default" ||
  value === "acceptEdits" ||
  value === "bypassPermissions" ||
  value === "plan" ||
  value === "dontAsk" ||
  value === "auto"
    ? value
    : undefined;

export function nativeReasoningEffort(engine: NativeSessionEngine, value: unknown): string | undefined {
  const levels =
    engine === "codex"
      ? ["none", "minimal", "low", "medium", "high", "xhigh"]
      : ["low", "medium", "high", "xhigh", "max"];
  return typeof value === "string" && levels.includes(value) ? value : undefined;
}

export type NativeTraceTime =
  | { readonly turn: number; readonly startedAt: string }
  | { readonly turn: number; readonly item: number; readonly recordedAt: string }
  | { readonly turn: number; readonly item: number; readonly durationMs: number };

export function nativeRecordedTime(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value))
    return;
  const time = Date.parse(value);
  return Number.isFinite(time) && time >= 0 ? new Date(time).toISOString() : undefined;
}

export interface NativeHistoryRecords {
  readonly session: NativeHistorySummary;
  readonly turns: readonly NativeHistoryTurn[];
  readonly traceTimes?: readonly NativeTraceTime[];
  readonly hasOtherBranches?: true;
  /** Private verification evidence. Excluded from history DTOs and display caches. */
  readonly nativePreferences?: NativeCodexSettings;
  readonly controlTurns?: readonly { readonly id: string; readonly digest: string }[];
  readonly branchEvidence?: NativeHistoryRecords["controlTurns"];
}
export type NativeHistoryImagePosition = { turn: number; item: number; image: number };
export type NativeHistoryImageReceiver = NativeHistoryImagePosition & { receive(dataUrl: string): void };

/** Accept only inline image bytes supplied by the original history record. */
export const nativeHistoryImageBase64Limit = Math.ceil(conversationImageByteLimit / 3) * 4;
export function nativeEmbeddedImage(dataUrl: unknown): string | undefined {
  return typeof dataUrl === "string" &&
    dataUrl.length <= nativeHistoryImageBase64Limit + "data:image/webp;base64,".length &&
    /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(dataUrl)
    ? dataUrl
    : undefined;
}
export interface NativeHistoryReader {
  list(input: { cwd?: string; archived: boolean; limit: number; cursor?: string }): Promise<NativeHistoryPage>;
  read(
    nativeId: string,
    cwd: string,
    strict?: boolean,
    receiveImage?: NativeHistoryImageReceiver,
  ): Promise<(NativeHistoryRecords & { watchPath?: string }) | undefined>;
}

export const nativeHistoryId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
export const nativeHistoryLabel = (value: unknown, limit = 240) =>
  typeof value === "string"
    ? value
        .slice(0, limit)
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .trim()
    : "";
export function nativeHistoryText(
  kind: "user" | "assistant",
  value: unknown,
  hasImage = false,
  embeddedImages?: readonly string[],
): Extract<NativeHistoryItem, { kind: "user" | "assistant" }> | undefined {
  const raw = typeof value === "string" ? value : "";
  const text = raw.slice(0, 64_000).replace(/\0/g, "");
  if (!text && !hasImage) return;
  return {
    kind,
    text: text || "〔图片〕",
    ...(hasImage ? { hasImage: true } : {}),
    ...(embeddedImages?.length ? { embeddedImages } : {}),
    ...(raw.length > 64_000 ? { truncated: true } : {}),
  };
}

export interface NativeSessionCacheTarget {
  readonly source: NativeSessionSource;
  readonly associationId: string;
}

export interface NativeSessionHistoryCache extends NativeHistoryRecords {
  readonly version: string;
  readonly confirmedAt: number;
}

export interface NativeSessionCacheView {
  readonly associationId: string;
  readonly state: "unverified" | "ready" | "missing" | "unavailable" | "source-changed";
  readonly cache?: NativeSessionHistoryCache;
  readonly watching?: "active" | "unavailable";
}

export type NativeManagementChange = { type: "rename"; title: string } | { type: "archive" | "restore" };
export type NativeArchiveScope = "native" | "workbench";
export type NativeManagementState = {
  associationId: string;
  source: NativeSessionSource;
  title: string;
  cwd: string;
  revision: number;
  nativeId: string;
  archived: boolean;
  archiveScope: NativeArchiveScope;
  directoryReady: boolean;
  proof: string;
};
export type NativeManagementReceipt =
  | { state: "accepted" | "unknown"; requestId: string }
  | { state: "confirmed"; requestId: string; revision: number }
  | { state: "failed"; requestId: string; message: string };

/** A display-only POSIX shell command. The caller never launches a terminal. */
export function nativeResumeCommand(engine: NativeSessionEngine, cwd: string, nativeId: string): string | undefined {
  if (!cwd.startsWith("/") || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(cwd) || !nativeHistoryId(nativeId)) return;
  const quote = (value: string) => "'" + value.replaceAll("'", "'\"'\"'") + "'";
  const resume = engine === "codex" ? `codex resume -- ${quote(nativeId)}` : `claude --resume=${quote(nativeId)}`;
  return `cd ${quote(cwd)} && ${resume}`;
}
