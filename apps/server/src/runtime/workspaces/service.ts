import { isAbsolute } from "node:path";
import { createHash } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import type {
  Conversation,
  WorkspaceScope,
  WorkspaceGitDiff,
  WorkspaceGitScope,
  WorkspaceEvents,
} from "@cwb/runtime-core";
import { RuntimeServiceError } from "../service-errors.js";
import { searchWorkspacePaths, workspaceFile, workspaceTree } from "./files.js";
import { WorkspaceGit } from "./git.js";
export class WorkspaceService {
  private closed = false;
  private readonly generations = new Map<string, number>();
  invalidate(id: string) {
    this.generations.set(id, (this.generations.get(id) ?? 0) + 1);
  }
  private readonly pending = new Set<Promise<unknown>>();
  private readonly git = new WorkspaceGit();
  constructor(
    private readonly conversations: () => Conversation[],
    private readonly toolEvents?: (id: string, after: number, limit: number) => Omit<WorkspaceEvents, "scope">,
  ) {}
  async close() {
    this.closed = true;
    this.git.close();
    await Promise.allSettled([...this.pending]);
  }
  private async capture(conversationId: string): Promise<WorkspaceScope> {
    if (this.closed) throw new RuntimeServiceError("工作区已关闭。", 503);
    const conversation = this.conversations().find((item) => item.id === conversationId);
    if (!conversation || conversation.purpose) throw new RuntimeServiceError("私有会话不存在。", 404);
    if (!isAbsolute(conversation.cwd)) throw new RuntimeServiceError("会话工作目录必须为绝对路径。", 422);
    const generation = this.generations.get(conversationId) ?? 0;
    let root: string, info: Awaited<ReturnType<typeof stat>>;
    try {
      root = await realpath(conversation.cwd);
      info = await stat(root);
      if (!info.isDirectory()) throw new Error();
    } catch {
      throw new RuntimeServiceError("会话工作目录不存在或不可读取。", 422);
    }
    const scopeId = createHash("sha256")
      .update(JSON.stringify([conversationId, conversation.cwd, root, info.dev, info.ino, generation]))
      .digest("hex");
    return { conversationId, cwd: conversation.cwd, root, scopeId };
  }
  private track<T>(work: () => Promise<T>): Promise<T> {
    const pending = work();
    this.pending.add(pending);
    void pending.finally(() => this.pending.delete(pending)).catch(() => {});
    return pending;
  }
  scope(id: string) {
    return this.track(async () => {
      const scope = await this.capture(id);
      if ((await this.capture(id)).scopeId !== scope.scopeId)
        throw new RuntimeServiceError("会话工作目录已变化。", 409);
      return scope;
    });
  }
  private read<T>(id: string, expected: string, operation: (scope: WorkspaceScope) => Promise<T>): Promise<T> {
    return this.track(async () => {
      const scope = await this.capture(id);
      if (!expected || scope.scopeId !== expected) throw new RuntimeServiceError("工作区已变化，请重新打开。", 409);
      let result: T;
      try {
        result = await operation(scope);
      } catch (error) {
        if (
          !(error instanceof RuntimeServiceError) &&
          ["ENOENT", "ENOTDIR", "EACCES", "EPERM", "ELOOP", "EBUSY"].includes(
            (error as NodeJS.ErrnoException)?.code ?? "",
          )
        )
          throw new RuntimeServiceError("工作区文件已变化或不可读取，请刷新。", 422);
        throw error;
      }
      if ((await this.capture(id)).scopeId !== expected)
        throw new RuntimeServiceError("读取期间会话工作目录已变化。", 409);
      if (Buffer.byteLength(JSON.stringify(result)) > 3_145_728)
        throw new RuntimeServiceError("工作区结果超过 3 MiB 限制，请选择更具体的目录。", 413);
      return result;
    });
  }
  events(id: string, scopeId: string, after: number, limit = 200): Promise<WorkspaceEvents> {
    if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 500)
      throw new RuntimeServiceError("工作区事件分页无效。", 400);
    return this.read(id, scopeId, async (scope) => {
      if (!this.toolEvents) throw new RuntimeServiceError("工作区事件不可用。", 503);
      return { scope, ...this.toolEvents(id, after, limit) };
    });
  }
  tree(id: string, scopeId: string, path = "", cursor?: string) {
    return this.read(id, scopeId, (scope) => workspaceTree(scope, path, cursor));
  }
  searchPaths(id: string, scopeId: string, query: string) {
    return this.read(id, scopeId, (scope) => searchWorkspacePaths(scope, query));
  }
  file(id: string, scopeId: string, path: string) {
    return this.read(id, scopeId, (scope) => workspaceFile(scope, path));
  }
  status(id: string, scopeId: string, gitScope?: WorkspaceGitScope) {
    return this.read(id, scopeId, (scope) => this.git.status(scope, gitScope));
  }
  history(id: string, scopeId: string, offset = 0, gitScope?: WorkspaceGitScope) {
    return this.read(id, scopeId, (scope) => this.git.history(scope, offset, gitScope));
  }
  commit(id: string, scopeId: string, commit: string, gitScope?: WorkspaceGitScope) {
    return this.read(id, scopeId, (scope) => this.git.commit(scope, commit, gitScope));
  }
  diff(
    id: string,
    scopeId: string,
    path: string,
    kind: WorkspaceGitDiff["kind"],
    commit?: string,
    gitScope?: WorkspaceGitScope,
  ) {
    return this.read(id, scopeId, (scope) => this.git.diff(scope, path, kind, commit, gitScope));
  }
}
