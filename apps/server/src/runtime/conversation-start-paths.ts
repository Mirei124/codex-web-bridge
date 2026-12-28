import {
  messageWithReferences,
  validFirstConversationPathSearch,
  type FirstConversationDirectory,
  type FirstConversationPathReferences,
  type FirstConversationPathSearch,
} from "@cwb/runtime-core";
import { createHash } from "node:crypto";
import { lstat, realpath, stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { RuntimeServiceError } from "./service-errors.js";
import { scopedPath, searchWorkspacePaths } from "./workspaces/files.js";

async function canonicalScope(instanceId: string, draft: FirstConversationDirectory) {
  if (!isAbsolute(draft.cwd)) throw new RuntimeServiceError("工作目录必须是执行设备上的绝对目录", 400);
  try {
    const root = await realpath(draft.cwd);
    const directory = await stat(root, { bigint: true });
    if (!directory.isDirectory()) throw Error();
    const scopeId = createHash("sha256")
      .update(
        JSON.stringify([
          instanceId,
          draft.id,
          draft.conversationId,
          draft.executionId,
          root,
          String(directory.dev),
          String(directory.ino),
        ]),
      )
      .digest("hex");
    return { conversationId: draft.conversationId, cwd: draft.cwd, root, scopeId };
  } catch {
    throw new RuntimeServiceError("工作目录不存在或不可访问", 400);
  }
}
export async function searchFirstConversationPaths(instanceId: string, input: FirstConversationPathSearch) {
  if (!validFirstConversationPathSearch(input)) throw new RuntimeServiceError("首消息的路径搜索参数无效。", 400);
  const scope = await canonicalScope(instanceId, input);
  const result = await searchWorkspacePaths(scope, input.query);
  if ((await canonicalScope(instanceId, input)).scopeId !== scope.scopeId)
    throw new RuntimeServiceError("工作目录已变化，请重新查找路径。", 409);
  return result;
}
export async function verifyFirstConversationPaths(
  instanceId: string,
  draft: FirstConversationDirectory,
  references: FirstConversationPathReferences,
  input: string,
) {
  const scope = await canonicalScope(instanceId, draft);
  const changed = () => new RuntimeServiceError("工作目录或引用路径已变化，请重新查找路径。", 409);
  if (scope.scopeId !== references.scopeId) throw changed();
  const entries = await Promise.all(
    references.entries.map(async ({ path, kind }) => {
      const absolute = await scopedPath(scope, path);
      const current = await lstat(absolute).catch(() => {
        throw changed();
      });
      if (absolute !== resolve(scope.root, path) || !(kind === "directory" ? current.isDirectory() : current.isFile()))
        throw changed();
      return { kind, path: absolute };
    }),
  );
  const suffix = messageWithReferences("", entries);
  if (input !== suffix && !input.endsWith(`\n\n${suffix}`))
    throw new RuntimeServiceError("首消息中的路径引用不匹配。", 400);
  if ((await canonicalScope(instanceId, draft)).scopeId !== scope.scopeId) throw changed();
  return scope.root;
}
