import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from "react";
import Button from "@douyinfe/semi-ui/lib/es/button";
import Input from "@douyinfe/semi-ui/lib/es/input";
import type { WorkspaceGitChangeKind } from "@cwb/runtime-core";
import type { WorkspaceClient, WorkspaceTab } from "./client";
const changeLabels: Record<WorkspaceGitChangeKind, string> = {
  added: "新增",
  modified: "修改",
  deleted: "删除",
  "type-changed": "类型或权限变化",
  conflict: "冲突",
  unverified: "未核对",
};
/** Read-only content shared by the current sidebar and movable workspace panes. */
export function WorkspaceContent({
  client,
  tab,
  cwd,
  ready,
  activity,
  idle = false,
  onSelectTab,
  filterDraft,
}: {
  client: WorkspaceClient;
  tab: WorkspaceTab;
  cwd: string;
  ready: boolean;
  activity: ReactNode;
  idle?: boolean;
  onSelectTab(tab: WorkspaceTab): void;
  filterDraft?: { value: string; set(value: string): void };
}) {
  const state = useSyncExternalStore(client.subscribe, client.getState),
    prefix = useId();
  const [localFilter, setLocalFilter] = useState("");
  const controlledFilter = !!filterDraft;
  useEffect(() => {
    if (!controlledFilter) setLocalFilter("");
  }, [client, cwd, controlledFilter]);
  const fileFilter = filterDraft?.value ?? localFilter,
    setFileFilter = filterDraft?.set ?? setLocalFilter;
  const matchingEntries = state.tree?.entries.filter((entry) =>
    entry.name.toLocaleLowerCase().includes(fileFilter.trim().toLocaleLowerCase()),
  );
  const live = ready && !!state.scope;
  return (
    <>
      {(tab === "files" || (tab === "activity" && idle)) && (
        <div className={`workspace-discovery ${tab === "activity" ? "is-idle" : ""}`}>
          {tab === "activity" && (
            <>
              <h3>在工作区继续</h3>
              <p>浏览当前会话的文件、Git 和执行记录。</p>
            </>
          )}
          <label htmlFor={`${prefix}-file-filter`}>筛选当前目录文件</label>
          <Input
            id={`${prefix}-file-filter`}
            type="search"
            placeholder="按文件名查找…"
            value={fileFilter}
            onChange={(value) => {
              setFileFilter(value);
              if (tab !== "files") onSelectTab("files");
            }}
            aria-describedby={`${prefix}-file-filter-hint`}
          />
          <small id={`${prefix}-file-filter-hint`}>仅筛选当前目录已加载的条目</small>
          {tab === "activity" && (
            <div className="workspace-quick-actions">
              <Button htmlType="button" theme="borderless" disabled={!live} onClick={() => onSelectTab("files")}>
                文件<small>浏览当前目录</small>
              </Button>
              <Button htmlType="button" theme="borderless" disabled={!live} onClick={() => onSelectTab("git")}>
                Git<small>查看工作区变更</small>
              </Button>
              <Button htmlType="button" theme="borderless" disabled={!live} onClick={() => onSelectTab("history")}>
                历史<small>查看提交记录</small>
              </Button>
              <Button htmlType="button" theme="borderless" disabled={!ready} onClick={() => void client.open()}>
                刷新工作区<small>重新读取状态</small>
              </Button>
            </div>
          )}
        </div>
      )}
      {tab === "activity" ? (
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
              工作目录 · {cwd}
            </p>
          )}
          {live && (tab === "git" || tab === "history") && (
            <p className="workspace-root">
              Git 仓库根 · {(tab === "git" ? state.git : state.history)?.repositoryRoot ?? "尚未提供"}
            </p>
          )}
          {live && tab === "files" && (
            <>
              <div className="file-directory-heading">
                <span>{state.directory || "根目录"}</span>
                {state.tree?.parent !== null && state.tree?.parent !== undefined && (
                  <Button
                    htmlType="button"
                    size="small"
                    theme="outline"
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
                          htmlType="button"
                          type="tertiary"
                          theme="borderless"
                          size="small"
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
                      htmlType="button"
                      size="small"
                      theme="outline"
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
                  <img src={`data:${state.file.mimeType};base64,${state.file.data}`} alt={`${state.file.path} 预览`} />
                  <figcaption>{state.file.bytes.toLocaleString()} 字节</figcaption>
                </figure>
              )}
            </>
          )}
          {live && tab === "git" && (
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
                                htmlType="button"
                                size="small"
                                theme="outline"
                                onClick={() => void client.diff(change.path, "staged")}
                              >
                                暂存：{changeLabels[change.staged]}
                              </Button>
                            )}
                            {change.working && (
                              <Button
                                htmlType="button"
                                size="small"
                                theme="outline"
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
          {live && tab === "history" && (
            <>
              <p className="muted">当前目录范围内的提交，变更与首个父提交比较。</p>
              {state.history && (
                <>
                  <ul className="workspace-history-list">
                    {state.history.commits.map((commit) => (
                      <li key={commit.id}>
                        <Button
                          htmlType="button"
                          theme="borderless"
                          type="tertiary"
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
                      htmlType="button"
                      size="small"
                      theme="outline"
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
                          htmlType="button"
                          size="small"
                          theme="borderless"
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
          {live && tab !== "files" && state.diff && (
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
    </>
  );
}
