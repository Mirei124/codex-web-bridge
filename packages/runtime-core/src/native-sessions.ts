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
  | { readonly kind: "user" | "assistant"; readonly text: string; readonly hasImage?: true; readonly truncated?: true }
  | { readonly kind: "tool"; readonly tool: string; readonly status?: string };
export interface NativeHistoryTurn {
  readonly items: readonly NativeHistoryItem[];
}
export interface NativeHistoryPage {
  readonly entries: readonly NativeHistorySummary[];
  readonly nextCursor?: string;
}
export interface NativeHistoryRecords {
  readonly session: NativeHistorySummary;
  readonly turns: readonly NativeHistoryTurn[];
  /** Private verification evidence. Excluded from history DTOs and display caches. */
  readonly controlTurns?: readonly { readonly id: string; readonly digest: string }[];
}
export interface NativeHistoryReader {
  list(input: { cwd?: string; archived: boolean; limit: number; cursor?: string }): Promise<NativeHistoryPage>;
  read(
    nativeId: string,
    cwd: string,
    strict?: boolean,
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
): Extract<NativeHistoryItem, { kind: "user" | "assistant" }> | undefined {
  const raw = typeof value === "string" ? value : "";
  const text = raw.slice(0, 64_000).replace(/\0/g, "");
  if (!text && !hasImage) return;
  return {
    kind,
    text: text || "〔图片〕",
    ...(hasImage ? { hasImage: true } : {}),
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
