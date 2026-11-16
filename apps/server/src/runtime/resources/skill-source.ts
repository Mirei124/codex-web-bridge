import {
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  opendirSync,
  readSync,
  realpathSync,
  statSync,
  type Stats,
} from "node:fs";
import { createHash } from "node:crypto";
import { isAbsolute, join, relative, sep } from "node:path";
import { parseDocument } from "yaml";
import { ResourceError } from "./mcp-definition.js";

const maxFiles = 1000,
  maxBytes = 16 * 1024 * 1024,
  maxFileBytes = 2 * 1024 * 1024;
export interface SkillSourceInspection {
  readonly sourceRoot: string;
  readonly canonicalRoot: string;
  readonly hash: string;
  readonly nativeName: string;
  readonly description: string;
  readonly markdown: string;
  readonly files: readonly { path: string; hash: string; bytes: number; executable: boolean }[];
  readonly bytes: number;
  readonly directories: readonly string[];
}
/** Private file bytes for later per-execution materialization, never a public DTO. */
export interface SkillSourceSnapshot {
  readonly inspection: SkillSourceInspection;
  readonly contents: ReadonlyMap<string, Buffer>;
}
const same = (a: Stats, b: Stats) =>
  a.ino === b.ino &&
  a.dev === b.dev &&
  a.size === b.size &&
  a.mtimeMs === b.mtimeMs &&
  a.ctimeMs === b.ctimeMs &&
  a.mode === b.mode;

function metadata(markdown: string): { nativeName: string; description: string } {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (!match || Buffer.byteLength(match[1]!, "utf8") > 64 * 1024)
    throw new ResourceError("Skill 缺少有效的 YAML frontmatter，或元数据超限。", 422);
  let value: unknown;
  try {
    const doc = parseDocument(match[1]!, {
      version: "1.2",
      schema: "core",
      uniqueKeys: true,
      customTags: [],
      resolveKnownTags: false,
      prettyErrors: false,
    });
    if (doc.errors.length || doc.warnings.length) throw new Error();
    value = doc.toJS({ maxAliasCount: 0, mapAsMap: true });
  } catch {
    throw new ResourceError("Skill frontmatter 无法安全解析；重复字段、别名和自定义标签暂不支持。", 422);
  }
  if (!(value instanceof Map)) throw new ResourceError("Skill frontmatter 必须是字段映射。", 422);
  if ([...value.keys()].some((key) => !["name", "description", "metadata", "license", "compatibility"].includes(key)))
    throw new ResourceError(
      "Skill 包含当前不支持的 frontmatter 字段；工具预授权、hooks、分叉与模型覆盖尚不支持。",
      422,
    );
  const nativeName = value.get("name"),
    description = value.get("description");
  if (
    typeof nativeName !== "string" ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(nativeName) ||
    nativeName.length > 64 ||
    typeof description !== "string" ||
    !description.trim() ||
    description.length > 1024
  )
    throw new ResourceError("Skill 必须包含有效 name 和 description；name 仅支持小写字母、数字和单个连字符。", 422);
  if (markdown.slice(match[0].length).includes("!`"))
    throw new ResourceError("当前不支持 Skill 加载前的动态命令语法 !`…`，未执行或改写来源。", 422);
  return { nativeName, description };
}

/** Always reads the authoritative directory. No fallback or source writes, including on failure. */
export function readSkillSource(sourceRoot: string, sharedBudget?: { remainingBytes: number }): SkillSourceSnapshot {
  if (typeof sourceRoot !== "string" || !isAbsolute(sourceRoot) || /[\0\r\n]/.test(sourceRoot))
    throw new ResourceError("Skill 来源必须是绝对目录路径。");
  try {
    const root = realpathSync(sourceRoot);
    if (!lstatSync(root).isDirectory()) throw new ResourceError("Skill 来源不是有效目录。", 422);
    const checks: Array<() => boolean> = [],
      contents = new Map<string, Buffer>(),
      files: Array<{ path: string; hash: string; bytes: number; executable: boolean }> = [];
    let bytes = 0,
      entryCount = 0;
    const directories: string[] = [];
    function visit(directory: string, logical: string, ancestors: Set<string>, depth: number): void {
      if (depth > 20 || ancestors.has(directory))
        throw new ResourceError("Skill 目录层级过深或包含循环符号链接。", 422);
      const before = lstatSync(directory),
        next = new Set([...ancestors, directory]);
      checks.push(() => same(before, lstatSync(directory)));
      const handle = opendirSync(directory),
        names: string[] = [];
      try {
        let entry;
        while ((entry = handle.readSync())) {
          if (++entryCount > 2000) throw new ResourceError("Skill 超过目录与文件总数限制。", 413);
          names.push(entry.name);
        }
      } finally {
        handle.closeSync();
      }
      for (const name of names.sort()) {
        const entry = join(directory, name),
          path = logical ? logical + "/" + name : name,
          info = lstatSync(entry),
          resolved = realpathSync(entry);
        const rel = relative(root, resolved);
        if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel))
          throw new ResourceError("Skill 包含越出来源目录的符号链接，当前不支持。", 422);
        checks.push(() => same(info, lstatSync(entry)) && realpathSync(entry) === resolved);
        const target = statSync(resolved);
        if (target.isDirectory()) {
          directories.push(path);
          visit(resolved, path, next, depth + 1);
          continue;
        }
        if (!target.isFile()) throw new ResourceError("Skill 包含非常规文件，当前不支持。", 422);
        if (files.length >= maxFiles || target.size > maxFileBytes || bytes + target.size > maxBytes)
          throw new ResourceError("Skill 超过文件数或大小限制。", 413);
        if (sharedBudget) {
          sharedBudget.remainingBytes -= target.size;
          if (sharedBudget.remainingBytes < 0) throw new ResourceError("Skill 发现超过本轮读取预算。", 413);
        }
        const fd = openSync(resolved, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        let buffer: Buffer;
        try {
          const opened = fstatSync(fd);
          if (!opened.isFile() || !same(target, opened))
            throw new ResourceError("Skill 来源在读取期间变化，请重新读取。", 409);
          const bounded = Buffer.alloc(opened.size + 1);
          let offset = 0,
            count: number;
          while (offset < bounded.length && (count = readSync(fd, bounded, offset, bounded.length - offset, null)))
            offset += count;
          if (offset !== opened.size) throw new ResourceError("Skill 来源在读取期间变化，请重新读取。", 409);
          buffer = bounded.subarray(0, offset);
          if (!same(opened, fstatSync(fd))) throw new ResourceError("Skill 来源在读取期间变化，请重新读取。", 409);
          checks.push(() => same(opened, statSync(resolved)));
        } finally {
          closeSync(fd);
        }
        bytes += buffer.length;
        if (buffer.length > maxFileBytes || bytes > maxBytes)
          throw new ResourceError("Skill 超过文件数或大小限制。", 413);
        const hash = createHash("sha256").update(buffer).digest("hex");
        contents.set(path, buffer);
        files.push({ path, hash, bytes: buffer.length, executable: !!(target.mode & 0o111) });
      }
    }
    visit(root, "", new Set(), 0);
    if (!checks.every((check) => check()) || realpathSync(sourceRoot) !== root)
      throw new ResourceError("Skill 来源在读取期间变化，请重新读取。", 409);
    const entry = contents.get("SKILL.md");
    if (!entry) throw new ResourceError("Skill 来源缺少 SKILL.md。", 422);
    let markdown: string;
    try {
      markdown = new TextDecoder("utf-8", { fatal: true }).decode(entry);
    } catch {
      throw new ResourceError("SKILL.md 不是有效 UTF-8 文本。", 422);
    }
    const parsed = metadata(markdown),
      hash = createHash("sha256").update(JSON.stringify({ files, directories })).digest("hex");
    return {
      inspection: { sourceRoot, canonicalRoot: root, hash, ...parsed, markdown, files, directories, bytes },
      contents,
    };
  } catch (error) {
    if (error instanceof ResourceError) throw error;
    throw new ResourceError("Skill 来源无法安全读取，请检查目录、文件与访问权限；不会使用旧副本。", 422);
  }
}
