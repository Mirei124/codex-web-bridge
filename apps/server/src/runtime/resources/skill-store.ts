import { isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { SkillResourceSummary } from "@cwb/runtime-core";
import { record, resourceId, ResourceError } from "./mcp-definition.js";
import { PrivateResourceFile } from "./private-file.js";
export type SkillDefinition = SkillResourceSummary;
interface Document {
  version: 1;
  resources: SkillDefinition[];
  deletedIds: string[];
}
function validDefinition(value: unknown): value is SkillDefinition {
  return (
    record(value) &&
    Object.keys(value).every((key) => ["id", "revision", "name", "kind", "sourceRoot"].includes(key)) &&
    resourceId(value.id) &&
    Number.isSafeInteger(value.revision) &&
    (value.revision as number) > 0 &&
    value.kind === "skill" &&
    typeof value.name === "string" &&
    !!value.name.trim() &&
    value.name.length <= 200 &&
    typeof value.sourceRoot === "string" &&
    isAbsolute(value.sourceRoot) &&
    value.sourceRoot.length <= 8192 &&
    !/[\0\r\n]/.test(value.sourceRoot)
  );
}
function validDocument(value: unknown): value is Document {
  if (
    !record(value) ||
    value.version !== 1 ||
    Object.keys(value).some((key) => !["version", "resources", "deletedIds"].includes(key)) ||
    !Array.isArray(value.resources) ||
    !value.resources.every(validDefinition) ||
    !Array.isArray(value.deletedIds) ||
    !value.deletedIds.every(resourceId) ||
    new Set(value.deletedIds).size !== value.deletedIds.length
  )
    return false;
  const seen = new Set<string>(),
    deleted = value.deletedIds;
  return value.resources.every((item) => {
    const key = item.id + ":" + item.revision;
    if (seen.has(key) || deleted.includes(item.id)) return false;
    seen.add(key);
    return true;
  });
}
/** Metadata only: no source body, inspection cache or imported copy is authoritative here. */
export class SkillResourceStore {
  private readonly file: PrivateResourceFile<Document>;
  constructor(directory: string) {
    this.file = new PrivateResourceFile(directory, "skill-resources.json", validDocument);
  }
  private load() {
    return this.file.load(() => ({ version: 1, resources: [], deletedIds: [] }));
  }
  list(): SkillResourceSummary[] {
    const latest = new Map<string, SkillDefinition>();
    for (const item of this.load().document.resources)
      if (!latest.has(item.id) || latest.get(item.id)!.revision < item.revision) latest.set(item.id, item);
    return [...latest.values()];
  }
  hasIdentity(id: string): boolean {
    const { document } = this.load();
    return document.deletedIds.includes(id) || document.resources.some((item) => item.id === id);
  }
  deletedIds(): ReadonlySet<string> {
    return new Set(this.load().document.deletedIds);
  }
  isDeleted(id: string): boolean {
    return this.load().document.deletedIds.includes(id);
  }
  resolve(id: string, revision?: number): SkillDefinition {
    const values = this.load()
      .document.resources.filter((item) => item.id === id && (revision === undefined || item.revision === revision))
      .sort((a, b) => b.revision - a.revision);
    if (!values[0]) throw new ResourceError("Skill 资源不存在。", 404);
    return values[0];
  }
  save(value: SkillDefinition, expectedRevision?: number): SkillResourceSummary {
    if (!validDefinition(value)) throw new ResourceError("Skill 登记格式无效。");
    const { document, hash } = this.load();
    if (document.deletedIds.includes(value.id)) throw new ResourceError("资源 ID 已删除，不能复用。", 410);
    const previous = document.resources
      .filter((item) => item.id === value.id)
      .sort((a, b) => b.revision - a.revision)[0];
    if (expectedRevision === undefined && previous) {
      if (isDeepStrictEqual(previous, value)) return previous;
      throw new ResourceError("资源 ID 已存在且内容不同。", 409);
    }
    if (
      expectedRevision === undefined
        ? value.revision !== 1
        : !previous || previous.revision !== expectedRevision || value.revision !== expectedRevision + 1
    )
      throw new ResourceError("资源版本已变化，请重新读取后保存。", 409);
    this.file.save({ ...document, resources: [...document.resources, value] }, hash);
    return value;
  }
  remove(id: string, assertUnreferenced: () => void): void {
    const { document, hash } = this.load();
    if (document.deletedIds.includes(id)) return;
    if (!document.resources.some((item) => item.id === id)) throw new ResourceError("Skill 资源不存在。", 404);
    assertUnreferenced();
    this.file.save(
      {
        ...document,
        resources: document.resources.filter((item) => item.id !== id),
        deletedIds: [...document.deletedIds, id],
      },
      hash,
    );
  }
}
