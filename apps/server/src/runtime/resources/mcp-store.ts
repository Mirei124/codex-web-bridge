import { lstatSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { McpResourceSummary } from "@cwb/runtime-core";
import {
  documentLimit,
  ensurePrivateDirectory,
  MarkdownConflict,
  readMarkdown,
  saveMarkdown,
} from "../markdown-files.js";
import {
  record,
  resourceId,
  ResourceError,
  summarizeMcp,
  validMcpDefinition,
  type McpDefinition,
} from "./mcp-definition.js";

interface Document {
  version: 1;
  resources: McpDefinition[];
  deletedIds: string[];
}
function validDocument(value: unknown): value is Document {
  if (
    !record(value) ||
    value.version !== 1 ||
    Object.keys(value).some((key) => !["version", "resources", "deletedIds"].includes(key)) ||
    !Array.isArray(value.resources) ||
    !value.resources.every(validMcpDefinition) ||
    !Array.isArray(value.deletedIds) ||
    !value.deletedIds.every(resourceId) ||
    new Set(value.deletedIds).size !== value.deletedIds.length
  )
    return false;
  const identities = new Set<string>();
  const deletedIds = value.deletedIds;
  return value.resources.every((item) => {
    const key = `${item.id}:${item.revision}`;
    if (identities.has(key) || deletedIds.includes(item.id)) return false;
    identities.add(key);
    return true;
  });
}

/** Private immutable revisions, atomic file authority. Registration never launches a server. */
export class McpResourceStore {
  readonly path: string;
  constructor(readonly directory: string) {
    this.path = join(directory, "mcp-resources.json");
  }
  private checkDirectory(): void {
    ensurePrivateDirectory(this.directory);
    if (process.platform !== "win32" && lstatSync(this.directory).mode & 0o077)
      throw new ResourceError("资源目录权限过宽，请修复后重试。", 422);
  }
  private load(): { document: Document; hash: string | null } {
    try {
      this.checkDirectory();
      const info = lstatSync(this.path);
      if (!info.isFile() || info.isSymbolicLink() || (process.platform !== "win32" && info.mode & 0o077))
        throw new Error();
      const file = readMarkdown(this.path),
        value: unknown = JSON.parse(file.text);
      if (!validDocument(value)) throw new Error();
      return { document: value, hash: file.hash };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        return { document: { version: 1, resources: [], deletedIds: [] }, hash: null };
      throw new ResourceError("MCP 资源无法安全读取，请检查文件、格式与权限。", 422);
    }
  }
  list(): McpResourceSummary[] {
    const latest = new Map<string, McpDefinition>();
    for (const value of this.load().document.resources)
      if (!latest.has(value.id) || latest.get(value.id)!.revision < value.revision) latest.set(value.id, value);
    return [...latest.values()].map(summarizeMcp);
  }
  /** Server-private only; callers must never emit this object as public state. */
  resolve(id: string, revision: number): McpDefinition {
    const value = this.load().document.resources.find((item) => item.id === id && item.revision === revision);
    if (!value) throw new ResourceError("MCP 资源版本不存在。", 404);
    return structuredClone(value);
  }
  secretValues(): string[] {
    return [
      ...new Set(
        this.load()
          .document.resources.flatMap((value) => Object.values(value.transport === "stdio" ? value.env : value.headers))
          .filter(Boolean),
      ),
    ];
  }
  save(value: McpDefinition, expectedRevision?: number): McpResourceSummary {
    if (!validMcpDefinition(value)) throw new ResourceError("MCP 资源格式无效，或包含当前不支持的字段，未保存。");
    const { document, hash } = this.load();
    if (document.deletedIds.includes(value.id)) throw new ResourceError("资源 ID 已删除，不能复用。", 410);
    const previous = document.resources
      .filter((item) => item.id === value.id)
      .sort((a, b) => b.revision - a.revision)[0];
    if (expectedRevision === undefined && previous) {
      if (isDeepStrictEqual(previous, value)) return summarizeMcp(previous);
      throw new ResourceError("资源 ID 已存在且内容不同。", 409);
    }
    if (
      expectedRevision === undefined
        ? value.revision !== 1
        : !previous || previous.revision !== expectedRevision || value.revision !== expectedRevision + 1
    )
      throw new ResourceError("资源版本已变化，请重新读取后保存。", 409);
    this.persist({ ...document, resources: [...document.resources, structuredClone(value)] }, hash);
    return summarizeMcp(value);
  }
  /** The service must check Agent/execution references before requesting removal. */
  remove(id: string, assertUnreferenced: () => void): void {
    const { document, hash } = this.load();
    if (document.deletedIds.includes(id)) return;
    if (!document.resources.some((item) => item.id === id)) throw new ResourceError("资源不存在。", 404);
    assertUnreferenced();
    this.persist(
      {
        ...document,
        resources: document.resources.filter((item) => item.id !== id),
        deletedIds: [...document.deletedIds, id],
      },
      hash,
    );
  }
  private persist(document: Document, hash: string | null): void {
    const serialized = JSON.stringify(document);
    if (Buffer.byteLength(serialized, "utf8") > documentLimit)
      throw new ResourceError("资源库容量超过当前限制，未写入；请减少资源或私密字段内容。", 413);
    try {
      saveMarkdown(this.path, hash, serialized, () => this.checkDirectory());
    } catch (error) {
      if (error instanceof MarkdownConflict) throw new ResourceError("资源文件已变化，请重新读取并核对。", 409);
      // A write may already have completed: do not misclassify unknown I/O as a safe retry.
      throw new ResourceError("资源保存结果未确认，请重新读取核对，不要重复创建。", 503);
    }
  }
}
