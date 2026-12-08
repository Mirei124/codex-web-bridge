import { createHash } from "node:crypto";
import { constants, closeSync, fstatSync, lstatSync, openSync, opendirSync, readSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { PrivateResourceFile } from "./private-file.js";
import { record, resourceId, ResourceError } from "./mcp-definition.js";
import { parseNativeMcp, type NativeResourceSource } from "./native-mcp.js";
import { readSkillSource } from "./skill-source.js";
import type { SkillResourceStore } from "./skill-store.js";
import type { McpResourceStore } from "./mcp-store.js";

type Source = NativeResourceSource | "skills";
type Outcome = "registered" | "existing" | "unsupported" | "invalid" | "missing-variable" | "disabled" | "ignored";
export interface NativeResourceDiscovery {
  readonly initialized: boolean;
  readonly sources: readonly { source: Source; state: "available" | "missing" | "unreadable" | "limit" }[];
  readonly items: readonly { source: Source; ordinal: number; id: string; outcome: Outcome }[];
}
interface Ledger {
  version: 1;
  initialized: boolean;
  sources: NativeResourceDiscovery["sources"];
  items: NativeResourceDiscovery["items"];
  skillReplacements?: Record<string, string>;
}
const sources = ["skills", "codex", "claude"],
  outcomes = ["registered", "existing", "unsupported", "invalid", "missing-variable", "disabled", "ignored"];
function valid(value: unknown): value is Ledger {
  return (
    record(value) &&
    value.version === 1 &&
    typeof value.initialized === "boolean" &&
    Object.keys(value).every((key) =>
      ["version", "initialized", "sources", "items", "skillReplacements"].includes(key),
    ) &&
    (value.skillReplacements === undefined ||
      (record(value.skillReplacements) &&
        Object.entries(value.skillReplacements).length <= 200 &&
        Object.entries(value.skillReplacements).every(([source, id]) => resourceId(source) && resourceId(id)))) &&
    Array.isArray(value.sources) &&
    value.sources.length <= 3 &&
    value.sources.every(
      (item) =>
        record(item) &&
        Object.keys(item).length === 2 &&
        sources.includes(item.source as string) &&
        ["available", "missing", "unreadable", "limit"].includes(item.state as string),
    ) &&
    Array.isArray(value.items) &&
    value.items.length <= 600 &&
    value.items.every(
      (item) =>
        record(item) &&
        Object.keys(item).length === 4 &&
        sources.includes(item.source as string) &&
        Number.isSafeInteger(item.ordinal) &&
        (item.ordinal as number) > 0 &&
        resourceId(item.id) &&
        outcomes.includes(item.outcome as string),
    )
  );
}
/** Stable source identity makes a crash/repeated discovery unable to create duplicates or resurrect tombstones. */
export function nativeResourceId(source: Source, path: string, key: string) {
  const bytes = createHash("sha256")
    .update(JSON.stringify(["native-resource-v1", source, path, key]))
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 15) | 64;
  bytes[8] = (bytes[8]! & 63) | 128;
  const text = bytes.toString("hex");
  return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`;
}
/** Native configuration may be 0644, but must be a bounded regular leaf; never interpret helpers. */
export function readNativeResourceFile(path: string): string {
  if (!isAbsolute(path) || path.length > 4096 || /[\0\r\n]/.test(path))
    throw new ResourceError("原生资源来源路径无效。");
  const before = lstatSync(path);
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.size > 1024 * 1024 ||
    (process.getuid && before.uid !== process.getuid())
  )
    throw new Error();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const start = fstatSync(fd);
    if (
      !start.isFile() ||
      start.dev !== before.dev ||
      start.ino !== before.ino ||
      start.size !== before.size ||
      start.uid !== before.uid ||
      start.mode !== before.mode ||
      start.size > 1024 * 1024
    )
      throw new Error();
    const bytes = Buffer.alloc(start.size + 1);
    let offset = 0,
      count: number;
    while (offset < bytes.length && (count = readSync(fd, bytes, offset, bytes.length - offset, null))) offset += count;
    const end = fstatSync(fd),
      leaf = lstatSync(path);
    if (
      offset !== start.size ||
      end.size !== start.size ||
      end.mtimeMs !== start.mtimeMs ||
      end.ctimeMs !== start.ctimeMs ||
      leaf.dev !== start.dev ||
      leaf.ino !== start.ino ||
      leaf.isSymbolicLink()
    )
      throw new Error();
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, offset));
  } finally {
    closeSync(fd);
  }
}
export class NativeResourceDiscoveryService {
  private readonly file: PrivateResourceFile<Ledger>;
  constructor(
    directory: string,
    private readonly home: string,
    private readonly env: Readonly<NodeJS.ProcessEnv>,
    private readonly skills: SkillResourceStore,
    private readonly mcp: McpResourceStore,
  ) {
    if (!isAbsolute(home)) throw new ResourceError("资源发现需要执行用户的绝对 home 目录。");
    this.file = new PrivateResourceFile(directory, "native-resource-discovery.json", valid);
  }
  private load() {
    return this.file.load(() => ({ version: 1, initialized: false, sources: [], items: [] }));
  }
  restoreSkill(ignoredId: string): NativeResourceDiscovery {
    this.refresh();
    const { document, hash } = this.load();
    if (!document.items.some((item) => item.source === "skills" && item.id === ignoredId && item.outcome === "ignored"))
      throw new ResourceError("该发现来源已变化，请重新读取资源库。", 409);
    const sourceId =
      Object.entries(document.skillReplacements ?? {}).find(([, id]) => id === ignoredId)?.[0] ?? ignoredId;
    const replacement = nativeResourceId("skills", sourceId, ignoredId);
    this.file.save(
      {
        ...document,
        items: document.items.filter((item) => item.id !== ignoredId),
        skillReplacements: { ...document.skillReplacements, [sourceId]: replacement },
      },
      hash,
    );
    return this.refresh();
  }
  refresh(): NativeResourceDiscovery {
    const loaded = this.load(),
      previous = loaded.document;
    const items = new Map(previous.items.map((item) => [item.id, item])),
      status = new Map(previous.sources.map((item) => [item.source, item]));
    const skillPath = join(this.home, ".agents/skills");
    try {
      const directory = opendirSync(skillPath),
        names: string[] = [];
      let limit = false;
      try {
        let entry;
        while ((entry = directory.readSync())) {
          if (names.length === 200) {
            limit = true;
            break;
          }
          names.push(entry.name);
        }
      } finally {
        directory.closeSync();
      }
      status.set("skills", { source: "skills", state: limit ? "limit" : "available" });
      const budget = { remainingBytes: 32 * 1024 * 1024 },
        registeredPaths = new Set(this.skills.list().map((item) => item.sourceRoot));
      for (const [index, name] of names.sort().entries()) {
        const path = join(skillPath, name),
          sourceId = nativeResourceId("skills", skillPath, name),
          id = previous.skillReplacements?.[sourceId] ?? sourceId,
          old = items.get(id);
        if (!old && [...items.values()].filter((item) => item.source === "skills").length >= 200) {
          status.set("skills", { source: "skills", state: "limit" });
          break;
        }
        if (this.skills.isDeleted(id)) {
          items.set(id, { source: "skills", ordinal: index + 1, id, outcome: "ignored" });
          continue;
        }
        if (this.skills.hasIdentity(id)) {
          if (!old) items.set(id, { source: "skills", ordinal: index + 1, id, outcome: "registered" });
          continue;
        }
        // A manually registered reference already covers this original directory.
        if (registeredPaths.has(path)) {
          items.set(id, { source: "skills", ordinal: index + 1, id, outcome: "existing" });
          continue;
        }
        if (old?.outcome === "existing" || old?.outcome === "ignored") {
          items.set(id, { source: "skills", ordinal: index + 1, id, outcome: "ignored" });
          continue;
        }
        try {
          const source = readSkillSource(path, budget).inspection;
          this.skills.save({ id, revision: 1, kind: "skill", name: source.nativeName, sourceRoot: path });
          items.set(id, { source: "skills", ordinal: index + 1, id, outcome: "registered" });
        } catch (error) {
          if (budget.remainingBytes < 0) {
            status.set("skills", { source: "skills", state: "limit" });
            break;
          }
          if (!(error instanceof ResourceError) || ![400, 413, 422].includes(error.statusCode)) throw error;
          items.set(id, { source: "skills", ordinal: index + 1, id, outcome: "unsupported" });
        }
      }
    } catch (error) {
      if (error instanceof ResourceError) throw error;
      status.set("skills", {
        source: "skills",
        state: (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unreadable",
      });
    }
    const removedMcp = this.mcp.deletedIds();
    for (const [id, item] of items) {
      if (item.source !== "skills" && item.outcome === "registered" && removedMcp.has(id))
        items.set(id, { ...item, outcome: "ignored" });
    }
    if (!previous.initialized)
      for (const source of ["codex", "claude"] as const) {
        const path = source === "codex" ? join(this.home, ".codex/config.toml") : join(this.home, ".claude.json");
        try {
          const parsed = parseNativeMcp(
            readNativeResourceFile(path),
            source,
            (key) => nativeResourceId(source, path, key),
            this.env,
          );
          status.set(source, { source, state: "available" });
          for (const entry of parsed) {
            const id = nativeResourceId(source, path, entry.key);
            if (this.mcp.hasIdentity(id)) {
              if (!items.has(id)) items.set(id, { source, ordinal: entry.ordinal, id, outcome: "existing" });
              continue;
            }
            const outcome = entry.value
              ? this.mcp.saveImport([entry.value]).length
                ? "registered"
                : "existing"
              : (entry.reason ?? "unsupported");
            items.set(id, { source, ordinal: entry.ordinal, id, outcome });
          }
        } catch (error) {
          if (error instanceof ResourceError && error.statusCode !== 422) throw error;
          status.set(source, {
            source,
            state: (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unreadable",
          });
        }
      }
    const next: Ledger = { ...previous, initialized: true, sources: [...status.values()], items: [...items.values()] };
    if (JSON.stringify(next) !== JSON.stringify(previous)) this.file.save(next, loaded.hash);
    return { initialized: next.initialized, sources: next.sources, items: next.items };
  }
}
