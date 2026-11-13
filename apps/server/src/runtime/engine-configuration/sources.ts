import { opendir, lstat, realpath } from "node:fs/promises";
import { isAbsolute, dirname, join } from "node:path";
import { homedir } from "node:os";
import { readMarkdown } from "../markdown-files.js";
import { EngineConfigurationError } from "./types.js";
export const engineSourceKinds = ["codex-config", "claude-config", "codex-auth"] as const;
export type EngineSourceKind = (typeof engineSourceKinds)[number];
export function sourceKind(value: unknown): EngineSourceKind {
  if (!engineSourceKinds.includes(value as EngineSourceKind))
    throw new EngineConfigurationError("请选择原生配置或登录来源用途。", 400);
  return value as EngineSourceKind;
}
function path(value: unknown): string {
  if (typeof value !== "string" || !isAbsolute(value) || value.length > 4096 || /[\0\r\n]/.test(value))
    throw new EngineConfigurationError("来源路径必须为有效绝对路径。", 400);
  return value;
}
export async function listEngineSources(kind: EngineSourceKind, directory = homedir(), cursor?: string) {
  sourceKind(kind);
  let root: string, version: string;
  try {
    root = await realpath(path(directory));
    const s = await lstat(root);
    if (!s.isDirectory()) throw Error();
    version = `${s.dev}:${s.ino}:${s.mtimeMs}:${s.ctimeMs}`;
  } catch (error) {
    if (error instanceof EngineConfigurationError) throw error;
    throw new EngineConfigurationError("来源目录不存在或不可读取。", 422);
  }
  let after = "";
  if (cursor) {
    try {
      const value = JSON.parse(Buffer.from(cursor, "base64url").toString());
      if (value.path !== root || value.version !== version || value.kind !== kind || typeof value.after !== "string")
        throw Error();
      after = value.after;
    } catch {
      throw new EngineConfigurationError("来源目录或分页已变化，请重新读取。", 409);
    }
  }
  const entries: { name: string; path: string; kind: "directory" | "file" }[] = [];
  let count = 0;
  try {
    for await (const entry of await opendir(root)) {
      if (++count > 10000) throw new EngineConfigurationError("来源目录项目过多，请选择更具体的目录。", 413);
      if (entry.isDirectory() || entry.isFile())
        entries.push({
          name: entry.name,
          path: join(root, entry.name),
          kind: entry.isDirectory() ? "directory" : "file",
        });
    }
    const final = await lstat(root);
    if (`${final.dev}:${final.ino}:${final.mtimeMs}:${final.ctimeMs}` !== version)
      throw new EngineConfigurationError("来源目录读取期间变化。", 409);
  } catch (error) {
    if (error instanceof EngineConfigurationError) throw error;
    throw new EngineConfigurationError("无法读取来源目录。", 422);
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const remaining = entries.filter((e) => e.name > after),
    page = remaining.slice(0, 200);
  return {
    kind,
    path: root,
    parent: dirname(root) === root ? null : dirname(root),
    entries: page,
    ...(remaining.length > 200
      ? {
          cursor: Buffer.from(JSON.stringify({ kind, path: root, version, after: page.at(-1)!.name })).toString(
            "base64url",
          ),
        }
      : {}),
  };
}
export function selectEngineSource(kind: EngineSourceKind, value: unknown) {
  sourceKind(kind);
  const selected = path(value);
  try {
    readMarkdown(selected);
  } catch {
    throw new EngineConfigurationError("无法安全选择来源；需有效的常规UTF-8文件，不能使用符号链接。", 422);
  }
  return { kind, path: selected };
}
