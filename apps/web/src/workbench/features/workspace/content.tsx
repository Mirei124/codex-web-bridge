import { colorClasses } from "../../components/ui/color-classes";
import { RefreshCw } from "lucide-react";
import { PanelHeader } from "../../components/ui/panel";
import { IconButton } from "../../components/ui/icon-button";
import type { DraftImage } from "../conversation-images/draft";
import { absoluteReference, type PathReference } from "../path-references/paths";
import { GroupTreeReferenceChoice, type GroupReferenceWorkspace } from "../path-references/group-tree-choice";
import { TreeReferenceChoice, type PathReferenceTargets } from "../path-references/tree-choice";
import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import type { WorkspaceGitChangeKind } from "@cwb/runtime-core";
import type { WorkspaceClient, WorkspaceTab } from "./client";
const gitGroups = [
  { label: "已暂存", kind: "staged" },
  { label: "未暂存", kind: "working" },
  { label: "未跟踪", kind: "working", untracked: true },
] as const;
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
  device,
  fixedPath,
  onPinFile,
  attachImage,
  referenceTargets,
  groupReferenceWorkspace,
  showRefresh = true,
  activity,
  idle = false,
  onSelectTab,
  filterDraft,
}: {
  client: WorkspaceClient;
  tab: WorkspaceTab;
  cwd: string;
  ready: boolean;
  device?: string;
  fixedPath?: string;
  onPinFile?(path: string): void;
  attachImage?(image: DraftImage): boolean;
  referenceTargets?: PathReferenceTargets;
  groupReferenceWorkspace?: GroupReferenceWorkspace;
  showRefresh?: boolean;
  activity: ReactNode;
  idle?: boolean;
  onSelectTab(tab: WorkspaceTab): void;
  filterDraft?: { value: string; set(value: string): void };
}) {
  const state = useSyncExternalStore(client.subscribe, client.getState),
    prefix = useId();
  const [localFilter, setLocalFilter] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [selectedReference, setSelectedReference] = useState<{ reference: PathReference; scopeId: string }>();
  const [imageNotice, setImageNotice] = useState<string>();
  const [referenceNotice, setReferenceNotice] = useState<{ path: string; message: string }>();
  useEffect(() => {
    setSelectedReference(undefined);
    setReferenceNotice(undefined);
    setImageNotice(undefined);
  }, [state.scope?.scopeId, client, ready]);
  const controlledFilter = !!filterDraft;
  useEffect(() => {
    if (!controlledFilter) setLocalFilter("");
  }, [client, cwd, controlledFilter]);
  const fileFilter = filterDraft?.value ?? localFilter,
    setFileFilter = filterDraft?.set ?? setLocalFilter;
  const matchingEntries = state.tree?.entries.filter(
    (entry) =>
      (showHidden || !entry.name.startsWith(".")) &&
      entry.name.toLocaleLowerCase().includes(fileFilter.trim().toLocaleLowerCase()),
  );
  const live = ready && !!state.scope;
  return (
    <>
      {((tab === "files" && !fixedPath) || (tab === "activity" && idle)) && (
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
            onChange={(event) => {
              setFileFilter(event.target.value);
              if (tab !== "files") onSelectTab("files");
            }}
            aria-describedby={`${prefix}-file-filter-hint`}
          />
          <small id={`${prefix}-file-filter-hint`}>仅筛选当前目录已加载的条目</small>
          {tab === "activity" && (
            <div className={`workspace-quick-actions ${colorClasses.cardActions}`}>
              <Button type="button" variant="ghost" disabled={!live} onClick={() => onSelectTab("files")}>
                文件<small>浏览当前目录</small>
              </Button>
              <Button type="button" variant="ghost" disabled={!live} onClick={() => onSelectTab("git")}>
                Git<small>查看工作区变更</small>
              </Button>
              <Button type="button" variant="ghost" disabled={!live} onClick={() => onSelectTab("history")}>
                历史<small>查看提交记录</small>
              </Button>
              <Button type="button" variant="ghost" disabled={!ready} onClick={() => void client.open()}>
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
          {showRefresh && (
            <PanelHeader
              className="workspace-content-header"
              actions={
                <IconButton
                  icon={<RefreshCw />}
                  label="刷新工作区"
                  disabled={!ready || state.loading.has("scope")}
                  onClick={() => void client.open()}
                />
              }
            >
              <h2>
                {fixedPath ? "文件预览" : tab === "files" ? "文件工作区" : tab === "git" ? "Git 变更" : "提交历史"}
              </h2>
            </PanelHeader>
          )}
          <div className="workspace-reading-controls">
            {state.loading.size > 0 && (
              <span className="muted" role="status">
                正在读取…
              </span>
            )}
          </div>
          {live && (
            <p className="workspace-root" title={cwd}>
              {device && `${device} · `}工作目录 · {state.scope?.cwd ?? cwd}
            </p>
          )}
          {live && (tab === "git" || tab === "history") && (
            <>
              <label className="workspace-git-scope">
                <input
                  type="checkbox"
                  checked={state.gitScope === "conversation"}
                  onChange={(event) => client.selectGitScope(event.target.checked ? "conversation" : "repository")}
                />
                仅会话目录
              </label>
              <p className="workspace-root">
                Git 仓库根 · {(tab === "git" ? state.git : state.history)?.repositoryRoot ?? "尚未提供"}
              </p>
            </>
          )}
          {live && tab === "files" && (
            <>
              {!fixedPath && (
                <>
                  <label>
                    <input
                      type="checkbox"
                      checked={showHidden}
                      onChange={(event) => setShowHidden(event.target.checked)}
                    />
                    显示点号文件
                  </label>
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
                        {matchingEntries?.map((entry) => {
                          const scope = state.scope!;
                          const reference =
                            (referenceTargets || groupReferenceWorkspace) && absoluteReference(scope, entry);
                          const expanded =
                            !!reference &&
                            selectedReference?.scopeId === scope.scopeId &&
                            selectedReference.reference.path === reference.path;
                          return (
                            <li key={entry.path}>
                              <div className="workspace-reference-row">
                                <Button
                                  type="button"

                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    void (entry.kind === "directory"
                                      ? client.directory(entry.path)
                                      : client.file(entry.path))
                                  }
                                  onDoubleClick={
                                    entry.kind === "file" && onPinFile ? () => onPinFile(entry.path) : undefined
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
                                {reference && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    aria-label={`引用路径 ${entry.name}`}
                                    aria-expanded={expanded}
                                    onClick={() => {
                                      setReferenceNotice(undefined);
                                      setSelectedReference(
                                        expanded ? undefined : { reference, scopeId: scope.scopeId },
                                      );
                                    }}
                                  >
                                    引用
                                  </Button>
                                )}
                              </div>
                              {expanded && referenceTargets && (
                                <TreeReferenceChoice
                                  reference={reference}
                                  targets={referenceTargets}
                                  close={() => setSelectedReference(undefined)}
                                  added={(target) => {
                                    setSelectedReference(undefined);
                                    setReferenceNotice({
                                      path: entry.path,
                                      message: `路径已加入「${target.title ?? target.id}」草稿。`,
                                    });
                                  }}
                                />
                              )}
                              {expanded && groupReferenceWorkspace && (
                                <GroupTreeReferenceChoice
                                  owner={groupReferenceWorkspace}
                                  target={client.target}
                                  scope={scope}
                                  entry={{ path: entry.path, kind: reference.kind }}
                                  added={(target) => {
                                    setSelectedReference(undefined);
                                    setReferenceNotice({
                                      path: entry.path,
                                      message: `路径已加入「${target.groupName}」草稿。`,
                                    });
                                  }}
                                />
                              )}
                              {referenceNotice?.path === entry.path && <p role="status">{referenceNotice.message}</p>}
                            </li>
                          );
                        })}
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
                </>
              )}
              {(fixedPath || state.preview?.kind === "file") && (
                <div className="workspace-preview-heading">
                  <h3 className="workspace-preview-title">{fixedPath ?? state.preview?.path}</h3>
                  {!fixedPath && onPinFile && state.preview && (
                    <Button type="button" size="sm" variant="outline" onClick={() => onPinFile(state.preview!.path)}>
                      固定文件
                    </Button>
                  )}
                </div>
              )}
              {state.fileMissing ? (
                <p role="status">此文件已删除或移走。</p>
              ) : (
                state.fileError && <p role="alert">{state.fileError}</p>
              )}
              {state.file?.kind === "text" && (
                <pre
                  key={state.file.path}
                  className="workspace-text-preview"
                  role="region"
                  aria-label="文件内容"
                  tabIndex={0}
                >
                  <code>{state.file.text || "（空文件）"}</code>
                </pre>
              )}
              {state.file?.kind === "image" && (
                <figure className="workspace-image-preview">
                  <img src={`data:${state.file.mimeType};base64,${state.file.data}`} alt={`${state.file.path} 预览`} />
                  {attachImage && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const file = state.file;
                        if (file?.kind !== "image") return;
                        const reference = absoluteReference(file.scope, { kind: "file", path: file.path });
                        if (!reference) return;
                        setImageNotice(
                          attachImage({
                            kind: "workspace",
                            path: file.path,
                            reference,
                            preview: `data:${file.mimeType};base64,${file.data}`,
                          })
                            ? "已加入本会话草稿，执行时读取最新版。"
                            : "无法添加，检查草稿图片数量或设备来源。",
                        );
                      }}
                    >
                      作为图片加入本会话
                    </Button>
                  )}
                  {imageNotice && <p role="status">{imageNotice}</p>}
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
                    {gitGroups.map(({ label, kind, ...group }) => {
                      const changes = state.git!.changes.filter((change) =>
                        kind === "staged"
                          ? !!change.staged
                          : !!change.working && !!change.untracked === "untracked" in group,
                      );
                      return (
                        changes.length > 0 && (
                          <section key={label}>
                            <h3>{label}</h3>
                            <ul className="workspace-change-list">
                              {changes.map((change) => (
                                <li key={change.path}>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => void client.diff(change.path, kind)}
                                  >
                                    <span>{change.path}</span>
                                    <small>{changeLabels[change[kind]!]}</small>
                                  </Button>
                                  {kind === "working" && change.warning && (
                                    <p className="field-hint">{change.warning}</p>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </section>
                        )
                      );
                    })}
                  </>
                ))}
            </>
          )}
          {live && tab === "history" && (
            <>
              <p className="muted">按当前分支显示提交，变更与首个父提交比较。</p>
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
                            {commit.id.slice(0, 8)} · {commit.author} ·{" "}
                            {new Date(commit.timestamp * 1000).toLocaleString()}
                          </small>
                        </Button>
                      </li>
                    ))}
                  </ul>
                  {state.history.commits.length === 0 && (
                    <p>{state.history.repositoryRoot ? "所选范围内尚无提交记录。" : "当前目录不是 Git 仓库。"}</p>
                  )}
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
                  {state.commit.changes.length === 0 && <p>此提交在所选范围内没有变更。</p>}
                </section>
              )}
            </>
          )}
          {live && tab !== "files" && state.diff && (
            <section>
              <h3 className="workspace-preview-title">{state.diff.path}</h3>
              {state.diff.diagnostic && <p className="field-hint">{state.diff.diagnostic}</p>}
              {!state.diff.binary && (
                <pre
                  key={JSON.stringify([state.diff.kind, state.diff.commit, state.diff.path])}
                  className="workspace-text-preview"
                  role="region"
                  aria-label="Git 差异"
                  tabIndex={0}
                >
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
