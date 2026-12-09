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
}
export interface KnowledgeDocument extends Omit<KnowledgeSummary, "excerpt"> {
  readonly text: string;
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
}
export interface KnowledgeFileWrite {
  readonly id: string;
  readonly documentId: string;
  readonly beforeHash: string | null;
  readonly afterHash: string;
  readonly state: "pending" | "applied" | "not_applied" | "conflict";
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
