import { createHash } from "node:crypto";
import type {
  SkillResourceSummary,
  SkillSourceInspection,
  McpResourceSummary,
  AgentResourceSelection,
  KnowledgeDocument,
  KnowledgeList,
  KnowledgePinSource,
} from "@cwb/runtime-core";
import { isKnowledgeDocumentId, isKnowledgeFolder, isKnowledgePins } from "@cwb/runtime-core";
import { record, uuid, RemoteError } from "./types.js";
const fail = (): never => {
  throw new RemoteError("远端资源或知识库回执格式无效。", 502);
};
const obj = (v: unknown) => (record(v) ? v : fail());
const text = (v: unknown, max = 8192): string =>
  typeof v === "string" && Buffer.byteLength(v, "utf8") <= max ? v : fail();
const num = (v: unknown, min = 0): number => (Number.isSafeInteger(v) && (v as number) >= min ? (v as number) : fail());
const id = (v: unknown): string => (uuid(v) ? v : fail());
const documentPath = (value: unknown) => (isKnowledgeDocumentId(value) ? value : fail());
const hash = (v: unknown): string => (typeof v === "string" && /^[a-f0-9]{64}$/.test(v) ? v : fail());
const list = <T>(v: unknown, read: (v: unknown) => T, max = 10000): T[] =>
  Array.isArray(v) && v.length <= max ? v.map(read) : fail();
export function skillReply(value: unknown): SkillResourceSummary {
  const v = obj(value);
  if (v.kind !== "skill") fail();
  return {
    id: id(v.id),
    revision: num(v.revision, 1),
    kind: "skill",
    name: text(v.name, 800),
    sourceRoot: text(v.sourceRoot),
  };
}
export function mcpReply(value: unknown): McpResourceSummary {
  const v = obj(value);
  if (v.kind !== "mcp" || !["stdio", "http"].includes(v.transport as string)) fail();
  return {
    id: id(v.id),
    revision: num(v.revision, 1),
    kind: "mcp",
    ...(v.description === undefined ? {} : { description: text(v.description, 4096) }),
    name: text(v.name, 800),
    transport: v.transport as "stdio" | "http",
    ...(v.endpointOrigin === undefined ? {} : { endpointOrigin: text(v.endpointOrigin) }),
    environmentKeys: list(v.environmentKeys, (x) => text(x, 800), 100),
    headerNames: list(v.headerNames, (x) => text(x, 800), 100),
  };
}
export const skillsReply = (v: unknown) => list(v, skillReply);
export const mcpsReply = (v: unknown) => list(v, mcpReply);
export function selectionReply(value: unknown, agentId: string): AgentResourceSelection {
  const v = obj(value);
  if (v.agentId !== agentId) fail();
  return { agentId, revision: num(v.revision), resourceIds: list(v.resourceIds, id, 100) };
}
export function sourceReply(value: unknown): SkillSourceInspection {
  const v = obj(value);
  return {
    sourceRoot: text(v.sourceRoot),
    canonicalRoot: text(v.canonicalRoot),
    hash: hash(v.hash),
    nativeName: text(v.nativeName, 800),
    description: text(v.description, 16384),
    markdown: text(v.markdown, 2097152),
    bytes: num(v.bytes),
    directories: list(v.directories, (x) => text(x), 2000),
    files: list(
      v.files,
      (x) => {
        const f = obj(x);
        if (typeof f.executable !== "boolean") fail();
        return { path: text(f.path), hash: hash(f.hash), bytes: num(f.bytes), executable: f.executable as boolean };
      },
      1000,
    ),
  };
}
export function knowledgePinsReply(value: unknown, documentId: string) {
  const { id, ...pins } = obj(value);
  if (id !== documentId || !isKnowledgePins(pins)) return fail();
  return { id: documentId, ...pins };
}
const sources = ["project", "agent", "global"];
function knowledgeSources(value: unknown): KnowledgePinSource[] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > sources.length ||
    value.some(
      (source, index) =>
        !sources.includes(source) || (index > 0 && sources.indexOf(source) <= sources.indexOf(value[index - 1])),
    )
  )
    return fail();
  return value;
}
export function documentReply(value: unknown, documentId: string): KnowledgeDocument {
  const v = obj(value);
  if (v.id !== documentId) fail();
  const body = text(v.text, 1000000),
    digest = hash(v.hash);
  if (createHash("sha256").update(body).digest("hex") !== digest) fail();
  if (v.pins !== undefined && !isKnowledgePins(v.pins)) fail();
  return {
    id: documentPath(v.id),
    title: text(v.title, 640),
    path: text(v.path),
    hash: digest,
    text: body,
    ...(isKnowledgePins(v.pins) ? { pins: v.pins } : {}),
  };
}
export function knowledgeReply(value: unknown): KnowledgeList {
  const v = obj(value);
  if (typeof v.hasMore !== "boolean" || num(v.limit, 1) > 100 || num(v.matched) > num(v.total)) fail();
  return {
    root: text(v.root),
    ...(v.folders === undefined
      ? {}
      : { folders: list(v.folders, (folder) => (isKnowledgeFolder(folder) && folder ? folder : fail())) }),
    query: text(v.query, 800),
    total: num(v.total),
    matched: num(v.matched),
    offset: num(v.offset),
    limit: num(v.limit, 1),
    hasMore: v.hasMore as boolean,
    documents: list(
      v.documents,
      (x) => {
        const d = obj(x);
        return {
          id: documentPath(d.id),
          title: text(d.title, 640),
          hash: hash(d.hash),
          path: text(d.path),
          excerpt: text(d.excerpt, 1500),
          ...(d.sources === undefined ? {} : { sources: knowledgeSources(d.sources) }),
        };
      },
      100,
    ),
    diagnostics: list(v.diagnostics, (x) => {
      const d = obj(x);
      return { name: text(d.name), error: text(d.error, 16384) };
    }),
  };
}
