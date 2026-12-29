import type { DesktopBridge, WorkspaceTarget } from "@cwb/desktop-contracts";
import type {
  WorkspaceScope,
  WorkspaceTree,
  WorkspaceFile,
  WorkspaceGitStatus,
  WorkspaceGitScope,
  WorkspaceGitHistory,
  WorkspaceGitCommit,
  WorkspaceGitDiff,
} from "@cwb/runtime-core";
import { errorMessage } from "../../client";
export type WorkspaceTab = "files" | "git" | "history" | "activity";
type Preview =
  { kind: "file"; path: string } | { kind: "diff"; path: string; diffKind: WorkspaceGitDiff["kind"]; commit?: string };
export interface WorkspaceState {
  tab: WorkspaceTab;
  scope?: WorkspaceScope;
  tree?: WorkspaceTree;
  file?: WorkspaceFile;
  git?: WorkspaceGitStatus;
  history?: WorkspaceGitHistory;
  commit?: WorkspaceGitCommit;
  diff?: WorkspaceGitDiff;
  preview?: Preview;
  fileMissing?: boolean;
  fileError?: string;
  gitScope: WorkspaceGitScope;
  directory: string;
  loading: ReadonlySet<string>;
  error?: string;
}
export type WorkspaceReader = Pick<
  DesktopBridge,
  | "workspaceScope"
  | "workspaceTree"
  | "workspaceFile"
  | "workspaceGitStatus"
  | "workspaceGitHistory"
  | "workspaceGitCommit"
  | "workspaceGitDiff"
> &
  Partial<Pick<DesktopBridge, "onRuntimeEvent" | "workspaceEvents">>;
/** One captured device/conversation; read lanes prevent late selections from replacing current content. */
export class WorkspaceClient {
  private state: WorkspaceState = { tab: "activity", directory: "", loading: new Set(), gitScope: "repository" };
  private listeners = new Set<() => void>();
  private epoch = 0;
  private reads = new Map<string, number>();
  private active = false;
  private previousScopeId?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private cursor = 0;
  private dispose?: () => void;
  constructor(
    private readonly bridge: WorkspaceReader,
    readonly target: WorkspaceTarget,
    private readonly gate: <T>(work: () => Promise<T>) => Promise<T> = (work) => work(),
    private readonly fixedPath?: string,
  ) {}
  getState = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private set(patch: Partial<WorkspaceState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  start(sequence: number) {
    this.stop();
    this.active = true;
    this.cursor = sequence;
    if (!this.target.remote)
      this.dispose = this.bridge.onRuntimeEvent?.(({ event }) => {
        if (!this.active) return;
        if (event.type === "conversation.updated" && event.conversation.id === this.target.conversationId)
          void this.open();
        else if (
          "conversationId" in event &&
          event.conversationId === this.target.conversationId &&
          ((event.type === "tool.completed" && ["file-change", "command", "tool"].includes(event.toolKind)) ||
            ((event.type === "execution.updated" || event.type === "execution.stored") &&
              ["completed", "failed", "cancelled", "unknown"].includes(event.execution.status)))
        )
          this.scheduleRefresh();
      });
    void this.open();
    return () => this.stop();
  }
  stop() {
    this.active = false;
    this.epoch++;
    this.dispose?.();
    this.dispose = undefined;
    clearTimeout(this.timer);
    clearTimeout(this.refreshTimer);
    this.set({
      scope: undefined,
      tree: undefined,
      file: undefined,
      fileMissing: false,
      fileError: undefined,
      git: undefined,
      history: undefined,
      commit: undefined,
      diff: undefined,
      loading: new Set(),
    });
  }
  private async read<T>(lane: string, call: () => Promise<T>, apply: (value: T) => void, scope = this.state.scope) {
    const epoch = this.epoch,
      ticket = (this.reads.get(lane) ?? 0) + 1;
    this.reads.set(lane, ticket);
    this.set({ loading: new Set(this.state.loading).add(lane) });
    const current = () =>
      this.active &&
      this.epoch === epoch &&
      this.reads.get(lane) === ticket &&
      (lane === "scope" || this.state.scope?.scopeId === scope?.scopeId);
    try {
      const value = await this.gate(() => {
        if (!current()) throw Error("读取已失效。");
        return call();
      });
      if (current()) apply(value);
    } catch (error) {
      if (current()) {
        if (typeof error === "object" && error && "statusCode" in error && error.statusCode === 409) {
          this.epoch++;
          clearTimeout(this.timer);
          this.set({
            scope: lane === "scope" ? undefined : this.state.scope,
            tree: undefined,
            file: undefined,
            fileMissing: false,
            fileError: undefined,
            git: undefined,
            history: undefined,
            commit: undefined,
            diff: undefined,
            loading: new Set(),
            error: "内容或目录已变化，可刷新后重试。",
          });
          if (this.target.remote && this.state.scope) this.queuePoll();
        } else if (lane === "scope") {
          this.set({ scope: undefined, error: errorMessage(error, "读取工作区范围失败，请刷新后重试。") });
        } else if (lane === "preview" && this.state.preview?.kind === "file") {
          this.set({
            file: undefined,
            fileMissing: typeof error === "object" && !!error && "statusCode" in error && error.statusCode === 404,
            fileError: errorMessage(error, "读取文件失败，请刷新后重试。"),
          });
        } else this.set({ error: errorMessage(error, "读取工作区失败，请刷新后重试。") });
      }
    } finally {
      if (current()) {
        const loading = new Set(this.state.loading);
        loading.delete(lane);
        this.set({ loading });
      }
    }
  }
  async open() {
    if (!this.active) return;
    this.epoch++;
    clearTimeout(this.timer);
    clearTimeout(this.refreshTimer);
    this.set({ loading: new Set(), error: undefined });
    await this.read(
      "scope",
      () => this.bridge.workspaceScope(this.target),
      (scope) => {
        if (scope.conversationId !== this.target.conversationId) throw Error("工作区会话身份不匹配。");
        if (this.previousScopeId && scope.scopeId !== this.previousScopeId)
          this.set({
            directory: "",
            preview: undefined,
            tree: undefined,
            file: undefined,
            fileMissing: false,
            fileError: undefined,
            git: undefined,
            history: undefined,
            commit: undefined,
            diff: undefined,
          });
        this.previousScopeId = scope.scopeId;
        this.set({ scope });
        void this.refresh(true);
        if (this.target.remote && this.bridge.workspaceEvents) this.queuePoll();
      },
    );
  }
  private clearPreview() {
    this.reads.set("preview", (this.reads.get("preview") ?? 0) + 1);
    const loading = new Set(this.state.loading);
    loading.delete("preview");
    this.set({
      preview: undefined,
      file: undefined,
      fileMissing: false,
      fileError: undefined,
      diff: undefined,
      loading,
    });
  }
  selectTab(tab: WorkspaceTab) {
    if (tab !== this.state.tab) this.clearPreview();
    this.set({ tab, error: undefined });
    void this.refresh();
  }
  private query() {
    const scope = this.state.scope;
    return scope ? { ...this.target, scopeId: scope.scopeId } : undefined;
  }
  selectGitScope(gitScope: WorkspaceGitScope) {
    if (this.state.gitScope === gitScope) return;
    for (const lane of ["git", "history", "commit", "preview"]) this.reads.set(lane, (this.reads.get(lane) ?? 0) + 1);
    this.set({ gitScope, git: undefined, history: undefined, commit: undefined, loading: new Set() });
    this.clearPreview();
    void this.refresh();
  }
  private scheduleRefresh() {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      if (this.active) void this.refresh();
    }, 150);
  }
  async refresh(manual = false) {
    const query = this.query();
    if (!this.active || !query) return;
    if (this.state.tab === "files") {
      if (this.fixedPath) {
        await this.file(this.fixedPath);
      } else {
        const tree = this.directory(this.state.directory);
        if (this.state.preview?.kind === "file") await this.file(this.state.preview.path);
        await tree;
      }
    }
    if (this.state.tab === "git") {
      await this.read(
        "git",
        () => this.bridge.workspaceGitStatus({ ...query, gitScope: this.state.gitScope }),
        (git) => this.set({ git }),
      );
      if (this.state.preview?.kind === "diff" && this.state.preview.diffKind !== "commit")
        await this.diff(this.state.preview.path, this.state.preview.diffKind);
    }
    if (this.state.tab === "history" && (manual || !this.state.history)) await this.history(false);
  }
  async directory(path: string, more = false) {
    const query = this.query();
    if (!query) return;
    if (!more) {
      if (path !== this.state.directory) this.set({ directory: path, tree: undefined, error: undefined });
    }
    const cursor = more ? this.state.tree?.cursor : undefined;
    const retainedCount = more ? 0 : (this.state.tree?.entries.length ?? 0);
    await this.read(
      "tree",
      async () => {
        let tree = await this.bridge.workspaceTree({ ...query, path, ...(cursor ? { cursor } : {}) });
        while (tree.cursor && tree.entries.length < retainedCount) {
          const next = await this.bridge.workspaceTree({ ...query, path, cursor: tree.cursor });
          if (next.path !== path || next.scope.scopeId !== query.scopeId || next.cursor === tree.cursor)
            throw Error("目录分页回执不匹配。");
          tree = { ...next, entries: [...tree.entries, ...next.entries] };
        }
        return tree;
      },
      (tree) => {
        if (tree.path !== path || tree.scope.scopeId !== query.scopeId) throw Error("目录回执不匹配。");
        this.set({
          tree: more && this.state.tree ? { ...tree, entries: [...this.state.tree.entries, ...tree.entries] } : tree,
        });
      },
    );
  }
  async file(path: string) {
    const query = this.query();
    if (!query) return;
    if (this.state.preview?.kind !== "file" || this.state.preview.path !== path)
      this.set({
        preview: { kind: "file", path },
        file: undefined,
        fileMissing: false,
        fileError: undefined,
        diff: undefined,
      });
    await this.read(
      "preview",
      () => this.bridge.workspaceFile({ ...query, path }),
      (file) => {
        if (file.path !== path || file.scope.scopeId !== query.scopeId) throw Error("文件回执不匹配。");
        this.set({ file, fileMissing: false, fileError: undefined });
      },
    );
  }
  async history(more: boolean) {
    const query = this.query();
    if (!query) return;
    const gitScope = this.state.gitScope;
    const previous = this.state.history?.commits.length ?? 0;
    const offset = more ? previous : 0;
    await this.read(
      "history",
      async () => {
        let history = await this.bridge.workspaceGitHistory({ ...query, gitScope, offset });
        while (!more && history.hasMore && history.commits.length < previous) {
          const nextOffset = history.commits.length;
          const next = await this.bridge.workspaceGitHistory({ ...query, gitScope, offset: nextOffset });
          if (next.offset !== nextOffset || next.scope.scopeId !== query.scopeId || !next.commits.length)
            throw Error("历史分页回执不匹配。");
          history = { ...next, offset, commits: [...history.commits, ...next.commits] };
        }
        return history;
      },
      (history) =>
        this.set({
          history:
            more && this.state.history
              ? { ...history, commits: [...this.state.history.commits, ...history.commits] }
              : history,
        }),
    );
  }
  async commit(commit: string) {
    const query = this.query();
    if (!query) return;
    this.clearPreview();
    this.set({ commit: undefined });
    await this.read(
      "commit",
      () => this.bridge.workspaceGitCommit({ ...query, gitScope: this.state.gitScope, commit }),
      (value) => this.set({ commit: value }),
    );
  }
  async diff(path: string, kind: WorkspaceGitDiff["kind"], commit?: string) {
    const query = this.query();
    if (!query) return;
    const preview = this.state.preview;
    if (preview?.kind !== "diff" || preview.path !== path || preview.diffKind !== kind || preview.commit !== commit)
      this.set({
        preview: { kind: "diff", path, diffKind: kind, commit },
        diff: undefined,
        file: undefined,
        error: undefined,
      });
    await this.read(
      "preview",
      () =>
        this.bridge.workspaceGitDiff({
          ...query,
          gitScope: this.state.gitScope,
          path,
          kind,
          ...(commit ? { commit } : {}),
        }),
      (diff) => this.set({ diff }),
    );
  }
  private queuePoll(delay = 750) {
    clearTimeout(this.timer);
    const epoch = this.epoch;
    this.timer = setTimeout(() => {
      if (this.active && this.epoch === epoch) void this.poll();
    }, delay);
  }
  private async poll() {
    const query = this.query();
    const readEvents = this.bridge.workspaceEvents?.bind(this.bridge);
    if (!query || !this.target.remote || !readEvents) return;
    const epoch = this.epoch,
      after = this.cursor;
    try {
      const page = await this.gate(() => {
        if (!this.active || this.epoch !== epoch) throw Error("读取已失效。");
        return readEvents({ ...query, after, limit: 200 });
      });
      if (!this.active || this.epoch !== epoch || this.state.scope?.scopeId !== query.scopeId) return;
      if (page.scope.scopeId !== query.scopeId || page.sequence < after || (page.hasMore && page.sequence === after))
        throw Error("工作区事件游标不匹配。");
      this.cursor = page.sequence;
      if (
        page.events.some(
          ({ event }) =>
            event.conversationId === this.target.conversationId &&
            ["file-change", "command", "tool"].includes(event.toolKind),
        )
      )
        this.scheduleRefresh();
      this.queuePoll(page.hasMore ? 0 : 750);
    } catch (error) {
      if (this.active && this.epoch === epoch) {
        if (typeof error === "object" && error && "statusCode" in error && error.statusCode === 409) {
          this.stop();
          this.active = true;
        }
        this.set({ error: errorMessage(error, "工作区更新中断，请刷新或重新连接设备。") });
        clearTimeout(this.timer);
      }
    }
  }
}
