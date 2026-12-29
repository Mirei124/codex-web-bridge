import { isAbsolute, resolve } from "node:path";
import { createHash } from "node:crypto";
import { lstat, realpath, stat } from "node:fs/promises";
import { lstatSync, realpathSync, statSync } from "node:fs";
import type {
  Conversation,
  GroupExecutionPath,
  WorkspaceScope,
  WorkspaceGitDiff,
  WorkspaceGitScope,
  WorkspaceEvents,
  NativeWorkspaceRead,
  NativeWorkspaceReply,
} from "@cwb/runtime-core";
import { RuntimeServiceError } from "../service-errors.js";
import { scopedPath, searchWorkspacePaths, workspaceFile, workspaceTree, workspacePath } from "./files.js";
import { WorkspaceGit } from "./git.js";
export type GroupWorkspaceBinding = {
  readonly conversationId: string;
  readonly groupId: string;
  readonly memberId: string;
  readonly cwd: string;
};
type BoundWorkspace = { id: string; cwd: string; fingerprint?: readonly string[] };
type WorkspaceBinding = GroupWorkspaceBinding | (() => Promise<BoundWorkspace>);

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
  private boundConversation(conversationId: string, binding?: GroupWorkspaceBinding) {
    if (this.closed) throw new RuntimeServiceError("工作区已关闭。", 503);
    const conversation = this.conversations().find((item) => item.id === conversationId);
    if (
      !conversation ||
      (!binding
        ? !!conversation.purpose
        : conversationId !== binding.conversationId ||
          conversation.cwd !== binding.cwd ||
          conversation.purpose?.groupId !== binding.groupId ||
          conversation.purpose.memberId !== binding.memberId)
    )
      throw new RuntimeServiceError("指定会话及其工作目录作用域不存在。", 404);
    if (!isAbsolute(conversation.cwd)) throw new RuntimeServiceError("会话工作目录必须为绝对路径。", 422);
    return conversation;
  }
  private async capture(conversationId: string, binding?: WorkspaceBinding): Promise<WorkspaceScope> {
    const native = typeof binding === "function";
    const conversation = native ? await binding() : this.boundConversation(conversationId, binding);
    if (this.closed) throw new RuntimeServiceError("工作区已关闭。", 503);
    if (conversation.id !== conversationId || !isAbsolute(conversation.cwd))
      throw new RuntimeServiceError("工作目录作用域不匹配。", 409);
    let root: string, info: Awaited<ReturnType<typeof stat>>;
    try {
      root = await realpath(conversation.cwd);
      info = await stat(root);
      if (!info.isDirectory()) throw new Error();
    } catch {
      throw new RuntimeServiceError("会话工作目录不存在或不可读取。", 422);
    }
    if (native && root !== conversation.cwd)
      throw new RuntimeServiceError("原生关联的工作目录已变化，请重新核对。", 409);
    return this.capturedScope(conversation, root, info, native ? undefined : binding);
  }
  private capturedScope(
    conversation: BoundWorkspace,
    root: string,
    info: { dev: number; ino: number },
    binding?: GroupWorkspaceBinding,
  ) {
    const conversationId = conversation.id;
    const generation = this.generations.get(conversationId) ?? 0;
    const scopeId = createHash("sha256")
      .update(
        JSON.stringify([
          conversationId,
          conversation.cwd,
          root,
          info.dev,
          info.ino,
          generation,
          ...(binding ? [binding.groupId, binding.memberId] : []),
          ...(conversation.fingerprint ?? []),
        ]),
      )
      .digest("hex");
    return { conversationId, cwd: conversation.cwd, root, scopeId };
  }
  private track<T>(work: () => Promise<T>): Promise<T> {
    const pending = work();
    this.pending.add(pending);
    void pending.finally(() => this.pending.delete(pending)).catch(() => {});
    return pending;
  }
  scope(id: string, binding?: WorkspaceBinding) {
    return this.track(async () => {
      const scope = await this.capture(id, binding);
      if ((await this.capture(id, binding)).scopeId !== scope.scopeId)
        throw new RuntimeServiceError("会话工作目录已变化。", 409);
      return scope;
    });
  }
  private read<T>(
    id: string,
    expected: string,
    operation: (scope: WorkspaceScope) => Promise<T>,
    binding?: WorkspaceBinding,
  ): Promise<T> {
    return this.track(async () => {
      const scope = await this.capture(id, binding);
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
      if ((await this.capture(id, binding)).scopeId !== expected)
        throw new RuntimeServiceError("读取期间会话工作目录已变化。", 409);
      if (Buffer.byteLength(JSON.stringify(result)) > 3_145_728)
        throw new RuntimeServiceError("工作区结果超过 3 MiB 限制，请选择更具体的目录。", 413);
      return result;
    });
  }
  async nativeRead(
    id: string,
    binding: () => Promise<BoundWorkspace>,
    input: NativeWorkspaceRead,
  ): Promise<NativeWorkspaceReply> {
    switch (input.kind) {
      case "scope":
        return { kind: input.kind, result: await this.scope(id, binding) };
      case "tree":
        return {
          kind: input.kind,
          result: await this.read(
            id,
            input.scopeId,
            (scope) => workspaceTree(scope, input.path ?? "", input.cursor),
            binding,
          ),
        };
      case "file":
        return {
          kind: input.kind,
          result: await this.read(id, input.scopeId, (scope) => workspaceFile(scope, input.path), binding),
        };
      case "status":
        return {
          kind: input.kind,
          result: await this.read(id, input.scopeId, (scope) => this.git.status(scope, "conversation"), binding),
        };
      case "history":
        return {
          kind: input.kind,
          result: await this.read(
            id,
            input.scopeId,
            (scope) => this.git.history(scope, input.offset ?? 0, "conversation"),
            binding,
          ),
        };
      case "commit":
        return {
          kind: input.kind,
          result: await this.read(
            id,
            input.scopeId,
            (scope) => this.git.commit(scope, input.commit, "conversation"),
            binding,
          ),
        };
      case "diff":
        return {
          kind: input.kind,
          result: await this.read(
            id,
            input.scopeId,
            (scope) => this.git.diff(scope, input.path, input.change, input.commit, "conversation"),
            binding,
          ),
        };
    }
  }

  searchGroupPaths(binding: GroupWorkspaceBinding, query: string) {
    return this.track(async () => {
      const scope = await this.capture(binding.conversationId, binding);
      return this.read(binding.conversationId, scope.scopeId, (value) => searchWorkspacePaths(value, query), binding);
    });
  }
  directGroupPath(id: string, scopeId: string, reference: GroupExecutionPath, binding?: GroupWorkspaceBinding) {
    const conversation = this.boundConversation(id, binding);
    const root = realpathSync(conversation.cwd);
    const stat = statSync(root);
    if (!stat.isDirectory() || this.capturedScope(conversation, root, stat, binding).scopeId !== scopeId)
      throw new RuntimeServiceError("工作区已变化，请重新选择路径。", 409);
    const path = resolve(root, workspacePath(reference.path));
    if (reference.path.split("/").some((part) => part.toLowerCase() === ".git") || realpathSync(path) !== path)
      throw new RuntimeServiceError("链接和 Git 元数据不能作为群路径引用。", 403);
    const file = lstatSync(path);
    if (reference.kind === "file" ? !file.isFile() : !file.isDirectory())
      throw new RuntimeServiceError("文件或目录类型已变化。", 422);
    return path;
  }
  validateGroupPath(id: string, scopeId: string, reference: GroupExecutionPath, binding?: GroupWorkspaceBinding) {
    return this.read(
      id,
      scopeId,
      async (scope): Promise<GroupExecutionPath> => {
        if (reference.path.split("/").some((part) => part.toLowerCase() === ".git"))
          throw new RuntimeServiceError("Git 元数据目录不能作为路径引用。", 403);
        const path = await scopedPath(scope, reference.path);
        if (path !== resolve(scope.root, reference.path))
          throw new RuntimeServiceError("链接不能作为群路径引用。", 403);
        const entry = await lstat(path);
        if (reference.kind === "file" ? !entry.isFile() : !entry.isDirectory())
          throw new RuntimeServiceError("文件或目录类型已变化，请重新选择。", 422);
        return { kind: reference.kind, path };
      },
      binding,
    );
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
