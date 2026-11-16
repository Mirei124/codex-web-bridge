import { listSourceFiles } from "../source-files.js";
import { isAbsolute } from "node:path";
import { readMarkdown } from "../markdown-files.js";
import { EngineConfigurationError } from "./types.js";
export const engineSourceKinds = ["codex-config", "claude-config", "codex-auth", "codex-mcp", "claude-mcp"] as const;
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
export function listEngineSources(kind: EngineSourceKind, directory?: string, cursor?: string) {
  sourceKind(kind);
  return listSourceFiles(kind, directory, cursor);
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
