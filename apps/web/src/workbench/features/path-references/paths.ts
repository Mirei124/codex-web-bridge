import type { DesktopBridge, WorkspaceTarget } from "@cwb/desktop-contracts";
import type { WorkspacePathSearch, WorkspaceScope } from "@cwb/runtime-core";

export type PathReference = WorkspacePathSearch["entries"][number];

export function absoluteReference(
  scope: WorkspaceScope,
  entry: { path: string; kind: string },
): PathReference | undefined {
  const windows = /^[A-Za-z]:[\\/]|^\\\\/.test(scope.root);
  if (
    (entry.kind !== "file" && entry.kind !== "directory") ||
    (!windows && !scope.root.startsWith("/")) ||
    entry.path.includes("\0") ||
    (windows && /[\\:]/.test(entry.path)) ||
    entry.path.split("/").some((part) => !part || part === "." || part === "..")
  )
    return;
  const separator = windows ? "\\" : "/";
  return {
    kind: entry.kind,
    path: scope.root.replace(windows ? /[\\/]+$/ : /\/+$/, "") + separator + entry.path.split("/").join(separator),
  };
}

export async function searchPathReferences(
  bridge: DesktopBridge,
  target: WorkspaceTarget,
  query: string,
  isCurrent: () => boolean,
) {
  const scope = await bridge.workspaceScope(target);
  if (scope.conversationId !== target.conversationId || !isCurrent()) throw Error("路径查找已失效。");
  const result = await bridge.workspaceSearchPaths({ ...target, scopeId: scope.scopeId, query });
  if (result.scope.scopeId !== scope.scopeId || result.scope.conversationId !== target.conversationId)
    throw Error("路径查找结果不属于当前会话。");
  return { entries: result.entries.flatMap((entry) => absoluteReference(scope, entry) ?? []), partial: result.partial };
}

export function messageWithReferences(text: string, references: readonly PathReference[] = []) {
  if (!references.length) return text;
  const rows = references.map(
    ({ path, kind }) => `- ${kind === "directory" ? "目录" : "文件"} ${JSON.stringify(path)}`,
  );
  return [text, ["路径引用（执行设备上的绝对路径，按 JSON 字符串表示）", ...rows].join("\n")]
    .filter(Boolean)
    .join("\n\n");
}
