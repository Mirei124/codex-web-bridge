import { isDeepStrictEqual } from "node:util";
import type { McpResourceSummary } from "@cwb/runtime-core";
import { PrivateResourceFile } from "./private-file.js";
import {
  record,
  resourceId,
  ResourceError,
  summarizeMcp,
  validMcpDefinition,
  mcpSecretValues,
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

export const mcpNameIdentity = (name: string) => name.trim().normalize("NFC").toLowerCase();
function latestDefinitions(resources: McpDefinition[]) {
  const latest = new Map<string, McpDefinition>();
  for (const value of resources)
    if (!latest.has(value.id) || latest.get(value.id)!.revision < value.revision) latest.set(value.id, value);
  return [...latest.values()];
}

/** Private immutable revisions, atomic file authority. Registration never launches a server. */
export class McpResourceStore {
  readonly path: string;
  private readonly file: PrivateResourceFile<Document>;
  constructor(readonly directory: string) {
    this.file = new PrivateResourceFile(directory, "mcp-resources.json", validDocument);
    this.path = this.file.path;
  }
  private load(): { document: Document; hash: string | null } {
    return this.file.load(() => ({ version: 1, resources: [], deletedIds: [] }));
  }
  list(): McpResourceSummary[] {
    return this.currentDefinitions().map(summarizeMcp);
  }
  currentDefinitions(): McpDefinition[] {
    return latestDefinitions(this.load().document.resources);
  }
  deletedIds(): ReadonlySet<string> {
    return new Set(this.load().document.deletedIds);
  }
  resolveLatest(id: string): McpDefinition {
    const value = latestDefinitions(this.load().document.resources).find((item) => item.id === id);
    if (!value) throw new ResourceError("MCP 资源不存在。", 404);
    return value;
  }
  hasIdentity(id: string): boolean {
    const { document } = this.load();
    return document.deletedIds.includes(id) || document.resources.some((item) => item.id === id);
  }
  /** Server-private only; callers must never emit this object as public state. */
  resolve(id: string, revision: number): McpDefinition {
    const value = this.load().document.resources.find((item) => item.id === id && item.revision === revision);
    if (!value) throw new ResourceError("MCP 资源版本不存在。", 404);
    return structuredClone(value);
  }
  secretValues(): string[] {
    return [...new Set(this.load().document.resources.flatMap(mcpSecretValues))];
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
    if (
      (!previous || mcpNameIdentity(previous.name) !== mcpNameIdentity(value.name)) &&
      latestDefinitions(document.resources).some(
        (item) => item.id !== value.id && mcpNameIdentity(item.name) === mcpNameIdentity(value.name),
      )
    )
      throw new ResourceError("此设备已有同名 MCP，请编辑已有登记或更换名称。", 409);
    this.persist({ ...document, resources: [...document.resources, structuredClone(value)] }, hash);
    return summarizeMcp(value);
  }
  saveImport(values: readonly McpDefinition[]): McpResourceSummary[] {
    const { document, hash } = this.load();
    const names = new Set(latestDefinitions(document.resources).map((item) => mcpNameIdentity(item.name)));
    const ids = new Set([...document.deletedIds, ...document.resources.map((item) => item.id)]);
    const accepted = [];
    for (const value of values) {
      if (!validMcpDefinition(value) || value.revision !== 1 || ids.has(value.id))
        throw new ResourceError("导入资源身份或定义无效。", 409);
      ids.add(value.id);
      const name = mcpNameIdentity(value.name);
      if (names.has(name)) continue;
      names.add(name);
      accepted.push(value);
    }
    if (accepted.length)
      this.persist({ ...document, resources: [...document.resources, ...structuredClone(accepted)] }, hash);
    return accepted.map(summarizeMcp);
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
    this.file.save(document, hash);
  }
}
