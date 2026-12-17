const uuidFileStem = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const safePart = /^[^<>:"\\|?*\u0000-\u001f\u007f]+$/u;

export const knowledgePathLimit = 1000;

function relativeKnowledgePath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= knowledgePathLimit &&
    value.split("/").every((part) => part.length <= 250 && safePart.test(part) && !/[. ]$/.test(part))
  );
}

export function isKnowledgeFolder(value: unknown): value is string {
  return value === "" || relativeKnowledgePath(value);
}

/** Device-local slash-delimited path without the final Markdown extension. */
export function isKnowledgeDocumentId(value: unknown): value is string {
  if (!relativeKnowledgePath(value)) return false;
  const name = value.split("/").at(-1)!;
  return !uuidFileStem.test(name.toLowerCase()) || uuidFileStem.test(name);
}

export function isNewKnowledgeDocumentId(value: unknown): value is string {
  return isKnowledgeDocumentId(value) && uuidFileStem.test(value.split("/").at(-1)!);
}

/** Keep the old UUID route for existing devices and pass file paths as query data. */
export function knowledgeDocumentRoute(id: string, query = new URLSearchParams()): string {
  if (uuidFileStem.test(id)) return `/knowledge/documents/${id}${query.size ? `?${query}` : ""}`;
  const params = new URLSearchParams(query);
  params.set("documentId", id);
  return `/knowledge/document?${params}`;
}

export function knowledgeFolder(id: string): string {
  return id.slice(0, Math.max(0, id.lastIndexOf("/")));
}

export function firstKnowledgeMatch(text: string, query: string): number {
  return query ? text.search(new RegExp(query.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&"), "iu")) : -1;
}

export interface KnowledgeSummary {
  readonly id: string;
  readonly title: string;
  readonly hash: string;
  readonly path: string;
  readonly excerpt: string;
  readonly sources?: readonly KnowledgePinSource[];
}
export interface KnowledgeDocument extends Omit<KnowledgeSummary, "excerpt"> {
  readonly text: string;
  readonly pins?: KnowledgePins;
  readonly historyKey?: string;
  readonly version?: string;
}
export interface KnowledgeDiagnostic {
  readonly name: string;
  readonly error: string;
}
export interface KnowledgeList {
  readonly root: string;
  readonly folders?: string[];
  readonly query: string;
  readonly documents: KnowledgeSummary[];
  readonly diagnostics: KnowledgeDiagnostic[];
  readonly total: number;
  readonly matched: number;
  readonly offset: number;
  readonly limit: number;
  readonly hasMore: boolean;
  readonly pinFilters?: KnowledgePinFilters;
}
export interface KnowledgeActor {
  readonly actor: "user" | "external" | "agent";
  readonly agentId?: string;
}

export interface KnowledgeFileWrite {
  readonly id: string;
  readonly documentId: string;
  readonly beforeHash: string | null;
  readonly afterHash: string;
  readonly state: "pending" | "applied" | "not_applied" | "conflict";
  readonly writer?: KnowledgeActor;
  readonly initialPins?: KnowledgePins;
  readonly publicationProof?: string;
}

export const knowledgeReferenceLimit = 8;

export function validKnowledgeReferences(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= knowledgeReferenceLimit &&
    new Set(value).size === value.length &&
    value.every((path) => typeof path === "string" && path.endsWith(".md") && isKnowledgeDocumentId(path.slice(0, -3)))
  );
}

export function sameKnowledgeReferences(left: readonly string[] = [], right: readonly string[] = []): boolean {
  return left.length === right.length && left.every((path, index) => path === right[index]);
}

export type KnowledgePinSource = "project" | "agent" | "global";
export interface KnowledgePinSelection {
  readonly projectIds: readonly string[];
  readonly agentIds: readonly string[];
  readonly global: boolean;
}
export interface KnowledgePins extends KnowledgePinSelection {
  readonly revision: number;
}
export interface KnowledgePinUpdate extends KnowledgePinSelection {
  readonly id: string;
  readonly expectedRevision: number;
}
export const emptyKnowledgePins: KnowledgePins = Object.freeze({
  revision: 0,
  projectIds: Object.freeze([]),
  agentIds: Object.freeze([]),
  global: false,
});
export const knowledgePinFilterKeys = ["pinProjects", "pinAgents", "pinGlobal"] as const;
export interface KnowledgePinFilters {
  pinProjects?: string;
  pinAgents?: string;
  pinGlobal?: "yes";
}
export function validKnowledgePinFilters(value: Record<string, unknown>): boolean {
  const validIds = (ids: unknown) => ids === undefined || (typeof ids === "string" && scopeIds(ids.split(",")));
  return (
    validIds(value.pinProjects) &&
    validIds(value.pinAgents) &&
    (value.pinGlobal === undefined || value.pinGlobal === "yes")
  );
}
export interface KnowledgeListInput extends KnowledgePinFilters {
  scope?: KnowledgePinSource;
  scopeId?: string;
  query?: string;
  offset?: number;
  limit?: number;
  folder?: string;
  conversationId?: string;
}
const scopeIds = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  new Set(value).size === value.length &&
  value.every((id) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(id));
const knowledgeRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const pinSelection = (v: Record<string, unknown>) =>
  scopeIds(v.projectIds) && scopeIds(v.agentIds) && typeof v.global === "boolean";
const revisionNumber = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
export function isKnowledgePinUpdate(v: unknown): v is KnowledgePinUpdate {
  return (
    knowledgeRecord(v) &&
    Object.keys(v).length === 5 &&
    isKnowledgeDocumentId(v.id) &&
    revisionNumber(v.expectedRevision) &&
    pinSelection(v)
  );
}
export function isKnowledgePins(v: unknown): v is KnowledgePins {
  return knowledgeRecord(v) && Object.keys(v).length === 4 && revisionNumber(v.revision) && pinSelection(v);
}
export function sameKnowledgePins(left: KnowledgePinSelection, right: KnowledgePinSelection) {
  const sameScope = (selected: readonly string[], stored: readonly string[]) => {
    const ids = new Set(stored);
    return selected.length === ids.size && new Set(selected).size === ids.size && selected.every((id) => ids.has(id));
  };
  return (
    left.global === right.global &&
    sameScope(left.projectIds, right.projectIds) &&
    sameScope(left.agentIds, right.agentIds)
  );
}

export interface KnowledgeVersionInfo extends KnowledgeActor {
  readonly title?: string;
  readonly version: string;
  readonly id: string;
  readonly hash: string;
  readonly pins: KnowledgePins;
  readonly at: number;
}

export interface KnowledgeVersion extends KnowledgeVersionInfo {
  readonly text: string;
}

export interface KnowledgeTrashEntry {
  readonly key: string;
  readonly last: KnowledgeVersionInfo;
  readonly deletedAt: number;
  readonly deletedBy: KnowledgeVersionInfo["actor"];
  readonly deletedByAgentId?: string;
}

export type KnowledgeHistoryRequest =
  | { action: "history"; key: string }
  | { action: "version"; key: string; version: string }
  | { action: "trash" }
  | { action: "move"; key: string; expectedVersion: string; destination: string }
  | { action: "delete"; key: string; expectedVersion: string }
  | { action: "restore"; key: string; expectedVersion: string; version: string; destination?: string; pins?: boolean }
  | { action: "purge"; key: string; expectedVersion: string }
  | { action: "clear"; key: string; versions: string[] };

export interface KnowledgeHistoryResult {
  readonly history?: KnowledgeVersionInfo[];
  readonly version?: KnowledgeVersion;
  readonly trash?: KnowledgeTrashEntry[];
  readonly document?: KnowledgeDocument;
}

const historyKey = (value: unknown): value is string => typeof value === "string" && uuidFileStem.test(value);
export function isKnowledgeHistoryRequest(value: unknown): value is KnowledgeHistoryRequest {
  if (!knowledgeRecord(value)) return false;
  const keys = (...allowed: string[]) => Object.keys(value).every((key) => key === "action" || allowed.includes(key));
  if (value.action === "trash") return keys();
  if (!historyKey(value.key)) return false;
  switch (value.action) {
    case "history":
      return keys("key");
    case "version":
      return keys("key", "version") && historyKey(value.version);
    case "clear":
      return (
        keys("key", "versions") &&
        Array.isArray(value.versions) &&
        value.versions.length > 0 &&
        value.versions.length <= 100 &&
        value.versions.every(historyKey)
      );
    case "delete":
    case "purge":
      return keys("key", "expectedVersion") && historyKey(value.expectedVersion);
    case "move":
      return (
        keys("key", "expectedVersion", "destination") &&
        historyKey(value.expectedVersion) &&
        isKnowledgeDocumentId(value.destination)
      );
    case "restore":
      return (
        keys("key", "expectedVersion", "version", "destination", "pins") &&
        historyKey(value.expectedVersion) &&
        historyKey(value.version) &&
        (value.destination === undefined || isKnowledgeDocumentId(value.destination)) &&
        (value.pins === undefined || typeof value.pins === "boolean")
      );
    default:
      return false;
  }
}

export const isKnowledgeHistoryRead = (value: KnowledgeHistoryRequest) =>
  value.action === "history" || value.action === "version" || value.action === "trash";

export const sharedKnowledgeMethod = "knowledge.shared-update";
export const sharedKnowledgeChoice = {
  shared: "修改共享原文",
  copy: "另建项目专用文档",
  reject: "拒绝修改",
} as const;

export interface KnowledgeProposal {
  readonly requestId: string;
  readonly executionId: string;
  readonly conversationId: string;
  readonly nativeTurnId: string;
  readonly attempt: number;
  readonly agentId: string;
  readonly projectId: string;
  readonly key: string;
  readonly path: string;
  readonly copyPath: string;
  readonly expectedVersion: string;
  readonly text: string;
  readonly textHash: string;
  readonly choice?: (typeof sharedKnowledgeChoice)[keyof typeof sharedKnowledgeChoice];
  readonly state: "pending" | "applying" | "applied" | "declined" | "conflict" | "unknown";
  readonly output?: { path: string; version?: string };
}
