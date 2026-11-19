import { useEffect, useState, useId, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import type { DesktopBridge, WorkspaceTarget } from "@cwb/desktop-contracts";
import type { WorkspaceGitChangeKind } from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { WorkspaceClient, type WorkspaceTab } from "./client";
const tabs: Array<[WorkspaceTab, string]> = [
  ["files", "文件"],
  ["git", "Git"],
  ["history", "历史"],
  ["activity", "活动"],
];
const changeLabels: Record<WorkspaceGitChangeKind, string> = {
  added: "新增",
  modified: "修改",
  deleted: "删除",
  "type-changed": "类型或权限变化",
  conflict: "冲突",
  unverified: "未核对",
};
export function WorkspaceSidebar({
  bridge,
  target,
  cwd,
  sequence,
  generation = 0,
  ready,
  activity,
  idle = false,
  pendingCount,
  id,
  controlId,
  onClose,
  gate,
}: {
  bridge: DesktopBridge;
  target: WorkspaceTarget;
  cwd: string;
  sequence: number;
  generation?: number;
  ready: boolean;
  activity: ReactNode;
  idle?: boolean;
  pendingCount: number;
  id: string;
  controlId: string;
  onClose(): void;
  gate?: <T>(work: () => Promise<T>) => Promise<T>;
}) {
  const client = useMemo(
    () => new WorkspaceClient(bridge, target, gate),
    [bridge, target.conversationId, target.remote?.hostId, target.remote?.instanceId, gate],
  );
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const prefix = useId(),
    tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  useEffect(() => {
    if (ready) return client.start(sequence);
    client.stop();
  }, [client, ready, cwd, generation]);
  const [fileFilter, setFileFilter] = useState("");
  useEffect(() => setFileFilter(""), [client, cwd]);
  const matchingEntries = state.tree?.entries.filter((entry) =>
    entry.name.toLocaleLowerCase().includes(fileFilter.trim().toLocaleLowerCase()),
  );
  const live = ready && !!state.scope;
  return (
    <aside className="file-workspace" id={id} aria-label="会话工作区">
      <header className="file-workspace-heading">
        <h2>工作区</h2>
        <div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!ready || state.loading.has("scope")}
            onClick={() => void client.open()}
          >
            刷新工作区
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              document.getElementById(controlId)?.focus();
              onClose();
            }}
          >
            关闭工作区
          </Button>
        </div>
      </header>
      <div role="tablist" aria-label="工作区内容" className="file-workspace-tabs">
        {tabs.map(([tab, label], index) => (
          <Button
            key={tab}
            type="button"
            role="tab"
            id={`${prefix}-${tab}`}
            aria-selected={state.tab === tab}
            aria-controls={`${prefix}-panel`}
            tabIndex={state.tab === tab ? 0 : -1}
            variant="ghost"
            size="sm"
            ref={(node) => {
              tabRefs.current[index] = node;
            }}
            onClick={() => client.selectTab(tab)}
            onKeyDown={(event) => {
              const next =
                event.key === "ArrowRight"
                  ? (index + 1) % tabs.length
                  : event.key === "ArrowLeft"
                    ? (index + tabs.length - 1) % tabs.length
                    : event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? tabs.length - 1
                        : undefined;
              if (next !== undefined) {
                event.preventDefault();
                tabRefs.current[next]?.focus();
              }
            }}
          >
            {label}
            {tab === "activity" && pendingCount > 0 ? ` (${pendingCount})` : ""}
          </Button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`${prefix}-panel`}
        aria-labelledby={`${prefix}-${state.tab}`}
        className="file-workspace-panel"
        tabIndex={state.tab === "activity" ? undefined : 0}
      >
        {(state.tab === "files" || (state.tab === "activity" && idle)) && (
          <div className={`workspace-discovery ${state.tab === "activity" ? "is-idle" : ""}`}>
            {state.tab === "activity" && (
              <>
                <h3>在工作区继续</h3>
                <p>浏览当前会话的文件、Git 和执行记录。</p>
              </>
            )}
            <label htmlFor={`${prefix}-file-filter`}>筛选当前目录文件</label>
            <input
              id={`${prefix}-file-filter`}
              type="search"
              placeholder="按文件名查找…"
              value={fileFilter}
              onChange={(event) => {
                setFileFilter(event.target.value);
                if (state.tab !== "files") client.selectTab("files");
              }}
              aria-describedby={`${prefix}-file-filter-hint`}
            />
            <small id={`${prefix}-file-filter-hint`}>仅筛选当前目录已加载的条目</small>
            {state.tab === "activity" && (
              <div className="workspace-quick-actions">
                <Button type="button" variant="ghost" disabled={!live} onClick={() => client.selectTab("files")}>
                  文件<small>浏览当前目录</small>
                </Button>
                <Button type="button" variant="ghost" disabled={!live} onClick={() => client.selectTab("git")}>
                  Git<small>查看工作区变更</small>
                </Button>
                <Button type="button" variant="ghost" disabled={!live} onClick={() => client.selectTab("history")}>
                  历史<small>查看提交记录</small>
                </Button>
                <Button type="button" variant="ghost" disabled={!ready} onClick={() => void client.open()}>
                  刷新工作区<small>重新读取状态</small>
                </Button>
              </div>
            )}
          </div>
        )}
        {state.tab === "activity" ? (
          idle ? null : (
            activity
          )
        ) : (
          <>
            {!ready && <p role="status">连接不可用。重新连接后可读取此工作区。</p>}
            {state.error && (
              <p role="alert" className="form-error">
                {state.error}
              </p>
            )}
            {state.loading.size > 0 && <p className="muted">正在读取…</p>}
            {live && (
              <p className="workspace-root" title={cwd}>
                {cwd}
              </p>
            )}
            {live && state.tab === "files" && (
              <>
                <div className="file-directory-heading">
                  <span>{state.directory || "根目录"}</span>
                  {state.tree?.parent !== null && state.tree?.parent !== undefined && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void client.directory(state.tree!.parent!)}
                    >
                      上级目录
                    </Button>
                  )}
                </div>
                {state.tree && (
                  <>
                    <ul className="workspace-file-list">
                      {matchingEntries?.map((entry) => (
                        <li key={entry.path}>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              void (entry.kind === "directory" ? client.directory(entry.path) : client.file(entry.path))
                            }
                            aria-pressed={state.preview?.kind === "file" && state.preview.path === entry.path}
                          >
                            <span>{entry.name}</span>
                            <small>
                              {entry.kind === "directory"
                                ? "目录"
                                : entry.kind === "symlink"
                                  ? "链接"
                                  : entry.kind === "other"
                                    ? "特殊文件"
                                    : ""}
                            </small>
                          </Button>
                        </li>
                      ))}
                    </ul>
                    {state.tree.entries.length === 0 && <p className="muted">此目录为空。</p>}
                    {state.tree.entries.length > 0 && !matchingEntries?.length && (
                      <p className="muted">已加载条目中没有匹配文件。</p>
                    )}
                    {state.tree.cursor && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={state.loading.has("tree")}
                        onClick={() => void client.directory(state.directory, true)}
                      >
                        加载更多文件
                      </Button>
                    )}
                  </>
                )}
                {state.preview?.kind === "file" && <h3 className="workspace-preview-title">{state.preview.path}</h3>}
                {state.file?.kind === "text" && (
                  <pre className="workspace-text-preview" role="region" aria-label="文件内容" tabIndex={0}>
                    <code>{state.file.text || "（空文件）"}</code>
                  </pre>
                )}
                {state.file?.kind === "image" && (
                  <figure className="workspace-image-preview">
                    <img
                      src={`data:${state.file.mimeType};base64,${state.file.data}`}
                      alt={`${state.file.path} 预览`}
                    />
                    <figcaption>{state.file.bytes.toLocaleString()} 字节</figcaption>
                  </figure>
                )}
              </>
            )}
            {live && state.tab === "git" && (
              <>
                <p className="muted">按文件原文比较，不应用仓库的过滤或换行转换。</p>
                {state.git &&
                  (!state.git.available ? (
                    <p>当前目录不是 Git 仓库。</p>
                  ) : (
                    <>
                      <p className="workspace-branch">
                        {state.git.branch ?? "未命名分支"}
                        {state.git.head ? ` · ${state.git.head.slice(0, 8)}` : " · 尚无提交"}
                      </p>
                      {state.git.partial && <p role="status">仅显示部分结果；未核对项不表示没有修改。</p>}
                      {state.git.diagnostics.map((text, index) => (
                        <p key={index} className="field-hint">
                          {text}
                        </p>
                      ))}
                      {state.git.changes.length === 0 && (
                        <p>{state.git.partial ? "当前未列出可核对的变更。" : "没有发现原文变更。"}</p>
                      )}
                      <ul className="workspace-change-list">
                        {state.git.changes.map((change) => (
                          <li key={change.path}>
                            <strong>{change.path}</strong>
                            <div>
                              {change.staged && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => void client.diff(change.path, "staged")}
                                >
                                  暂存：{changeLabels[change.staged]}
                                </Button>
                              )}
                              {change.working && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => void client.diff(change.path, "working")}
                                >
                                  工作区：{changeLabels[change.working]}
                                </Button>
                              )}
                            </div>
                            {change.warning && <p className="field-hint">{change.warning}</p>}
                          </li>
                        ))}
                      </ul>
                    </>
                  ))}
              </>
            )}
            {live && state.tab === "history" && (
              <>
                <p className="muted">当前目录范围内的提交，变更与首个父提交比较。</p>
                {state.history && (
                  <>
                    <ul className="workspace-history-list">
                      {state.history.commits.map((commit) => (
                        <li key={commit.id}>
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => void client.commit(commit.id)}
                            aria-pressed={state.commit?.commit === commit.id}
                          >
                            <span>{commit.subject || "（无标题）"}</span>
                            <small>
                              {commit.id.slice(0, 8)} · {commit.author}
                            </small>
                          </Button>
                        </li>
                      ))}
                    </ul>
                    {state.history.commits.length === 0 && <p>此目录尚无提交记录。</p>}
                    {state.history.hasMore && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={state.loading.has("history")}
                        onClick={() => void client.history(true)}
                      >
                        加载更多提交
                      </Button>
                    )}
                  </>
                )}
                {state.commit && (
                  <section>
                    <h3>提交 {state.commit.commit.slice(0, 8)}</h3>
                    <ul className="workspace-file-list">
                      {state.commit.changes.map((change) => (
                        <li key={change.path}>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => void client.diff(change.path, "commit", state.commit!.commit)}
                          >
                            <span>{change.path}</span>
                            <small>{changeLabels[change.kind]}</small>
                          </Button>
                        </li>
                      ))}
                    </ul>
                    {state.commit.changes.length === 0 && <p>此提交在当前目录中没有变更。</p>}
                  </section>
                )}
              </>
            )}
            {live && state.tab !== "files" && state.diff && (
              <section>
                <h3 className="workspace-preview-title">{state.diff.path}</h3>
                {state.diff.diagnostic && <p className="field-hint">{state.diff.diagnostic}</p>}
                {!state.diff.binary && (
                  <pre className="workspace-text-preview" role="region" aria-label="Git 差异" tabIndex={0}>
                    <code>{state.diff.text || "没有文本差异。"}</code>
                  </pre>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
