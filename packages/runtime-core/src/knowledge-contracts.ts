/** Canonical lowercase UUIDv4 avoids case aliases on case-insensitive filesystems. */
export const knowledgeIdPattern = "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$";
export function isKnowledgeDocumentId(value: unknown): value is string {
  return typeof value === "string" && new RegExp(knowledgeIdPattern).test(value);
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
