import { opendir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, dirname, join } from "node:path";
import { RuntimeServiceError } from "./service-errors.js";
const limit = 200,
  scanLimit = 10_000;
/** Read-only directory navigation; neither a file reader nor a shell escape. */
export async function listRuntimeDirectories(path = homedir(), cursor?: string) {
  if (typeof path !== "string" || !isAbsolute(path) || path.length > 4096 || /[\0\r\n]/.test(path))
    throw new RuntimeServiceError("目录路径必须为绝对路径。", 400);
  let canonical: string, info: Awaited<ReturnType<typeof stat>>;
  try {
    canonical = await realpath(path);
    info = await stat(canonical);
    if (!info.isDirectory()) throw new Error();
  } catch {
    throw new RuntimeServiceError("目录不存在或无法读取。", 422);
  }
  const version = `${info.dev}:${info.ino}:${info.mtimeMs}:${info.ctimeMs}`;
  let after = "";
  if (cursor) {
    try {
      const value = JSON.parse(Buffer.from(cursor, "base64url").toString());
      if (value.path !== canonical || value.version !== version || typeof value.after !== "string") throw new Error();
      after = value.after;
    } catch {
      throw new RuntimeServiceError("目录已变化或分页标记无效，请重新读取。", 409);
    }
  }
  const entries: Array<{ name: string; path: string; symlink: boolean }> = [];
  let scanned = 0;
  try {
    const directory = await opendir(canonical);
    for await (const entry of directory) {
      if (++scanned > scanLimit)
        throw new RuntimeServiceError("目录项目过多，当前最多扫描 10000 项；请选择更具体的路径。", 413);
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const child = join(canonical, entry.name);
      if (entry.isSymbolicLink()) {
        try {
          if (!(await stat(child)).isDirectory()) continue;
        } catch {
          continue;
        }
      }
      entries.push({ name: entry.name, path: child, symlink: entry.isSymbolicLink() });
    }
  } catch (error) {
    if (error instanceof RuntimeServiceError) throw error;
    throw new RuntimeServiceError("目录不可读取。", 422);
  }
  const final = await stat(canonical).catch(() => undefined);
  if (!final || `${final.dev}:${final.ino}:${final.mtimeMs}:${final.ctimeMs}` !== version)
    throw new RuntimeServiceError("目录读取期间已变化，请重新读取。", 409);
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const remaining = entries.filter((entry) => entry.name > after),
    page = remaining.slice(0, limit),
    hasMore = remaining.length > limit;
  return {
    path: canonical,
    parent: dirname(canonical) === canonical ? null : dirname(canonical),
    entries: page,
    ...(hasMore
      ? {
          cursor: Buffer.from(JSON.stringify({ path: canonical, version, after: page.at(-1)!.name })).toString(
            "base64url",
          ),
        }
      : {}),
  };
}
export async function selectRuntimeDirectory(path: string) {
  if (typeof path !== "string" || !isAbsolute(path) || path.length > 4096 || /[\0\r\n]/.test(path))
    throw new RuntimeServiceError("目录路径必须为绝对路径。", 400);
  try {
    const canonical = await realpath(path);
    if (!(await stat(canonical)).isDirectory()) throw new Error();
    return { path: canonical };
  } catch {
    throw new RuntimeServiceError("目录不存在或无法读取。", 422);
  }
}
