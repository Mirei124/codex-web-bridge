import { Checkbox } from "../../components/ui/checkbox";
import { Label } from "../../components/ui/label";
import { FieldDescription } from "../../components/ui/field-description";
import { FormError } from "../../components/ui/status";
import { ItemButton, ItemContent, ItemTitle, ItemDescription } from "../../components/ui/item";
import { TextPreview } from "../../components/ui/text-preview";
import { File, Folder, Link, RefreshCw } from "lucide-react";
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
  fixedGitScope,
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
  fixedGitScope?: "conversation";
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
    <div className="grid min-w-0 grid-cols-1 gap-3">
      {((tab === "files" && !fixedPath) || (tab === "activity" && idle)) && (
        <div className={`grid min-w-0 grid-cols-1 gap-2 ${tab === "activity" ? "mx-auto w-full max-w-lg" : ""}`}>
          {tab === "activity" && (
            <>
              <h3>在工作区继续</h3>
              <FieldDescription>浏览当前会话的文件、Git 和执行记录。</FieldDescription>
            </>
          )}
          <Label htmlFor={`${prefix}-file-filter`}>筛选当前目录文件</Label>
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
          <FieldDescription id={`${prefix}-file-filter-hint`}>仅筛选当前目录已加载的条目</FieldDescription>
          {tab === "activity" && (
            <div className="grid grid-cols-2 gap-2">
              <ItemButton disabled={!live} onClick={() => onSelectTab("files")}>
                <ItemContent>
                  <ItemTitle>文件</ItemTitle>
                  <ItemDescription>浏览当前目录</ItemDescription>
                </ItemContent>
              </ItemButton>
              <ItemButton disabled={!live} onClick={() => onSelectTab("git")}>
                <ItemContent>
                  <ItemTitle>Git</ItemTitle>
                  <ItemDescription>查看工作区变更</ItemDescription>
                </ItemContent>
              </ItemButton>
              <ItemButton disabled={!live} onClick={() => onSelectTab("history")}>
                <ItemContent>
                  <ItemTitle>历史</ItemTitle>
                  <ItemDescription>查看提交记录</ItemDescription>
                </ItemContent>
              </ItemButton>
              <ItemButton disabled={!ready} onClick={() => void client.open()}>
                <ItemContent>
                  <ItemTitle>刷新工作区</ItemTitle>
                  <ItemDescription>重新读取状态</ItemDescription>
                </ItemContent>
              </ItemButton>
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
          {!ready && <FieldDescription role="status">连接不可用。重新连接后可读取此工作区。</FieldDescription>}
          {showRefresh && (
            <PanelHeader
              actions={
                <IconButton
                  icon={<RefreshCw />}
                  label="刷新工作区"
                  tooltip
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
          {!live && state.loading.size > 0 && <FieldDescription role="status">正在读取…</FieldDescription>}
          {!live && state.error && <FormError>{state.error}</FormError>}
          {live && (
            <FieldDescription title={cwd}>
              {device && `${device} · `}工作目录 · {state.scope?.cwd ?? cwd}
            </FieldDescription>
          )}
          {live && (tab === "git" || tab === "history") && (
            <>
              {!fixedGitScope && (
                <div className="relative flex items-center gap-2">
                  <Checkbox
                    id={`${prefix}-git-scope`}
                    checked={state.gitScope === "conversation"}
                    onCheckedChange={(checked) => client.selectGitScope(checked ? "conversation" : "repository")}
                  />
                  <Label htmlFor={`${prefix}-git-scope`}>仅会话目录</Label>
                </div>
              )}
              <FieldDescription>
                Git 仓库根 · {(tab === "git" ? state.git : state.history)?.repositoryRoot ?? "尚未提供"}
              </FieldDescription>
            </>
          )}
          {live && tab === "files" && (
            <>
              {!fixedPath && (
                <>
                  <div className="relative flex items-center gap-2">
                    <Checkbox
                      id={`${prefix}-hidden-files`}
                      checked={showHidden}
                      onCheckedChange={(checked) => setShowHidden(checked === true)}
                    />
                    <Label htmlFor={`${prefix}-hidden-files`}>显示点号文件</Label>
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 wrap-anywhere">{state.directory || "根目录"}</span>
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
                      <ul className="space-y-1">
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
                              <div className="flex min-w-0 items-center gap-1">
                                <ItemButton
                                  size="compact"
                                  className="flex-1"
                                  title={entry.name}
                                  data-selected={state.preview?.kind === "file" && state.preview.path === entry.path}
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
                                  {entry.kind === "directory" ? (
                                    <Folder aria-hidden className="size-4 shrink-0" />
                                  ) : entry.kind === "symlink" ? (
                                    <Link aria-hidden className="size-4 shrink-0" />
                                  ) : (
                                    <File aria-hidden className="size-4 shrink-0" />
                                  )}
                                  <ItemContent>
                                    <ItemTitle>{entry.name}</ItemTitle>
                                    {entry.kind !== "file" && (
                                      <ItemDescription>
                                        {entry.kind === "directory"
                                          ? "目录"
                                          : entry.kind === "symlink"
                                            ? "链接"
                                            : entry.kind === "other"
                                              ? "特殊文件"
                                              : ""}
                                      </ItemDescription>
                                    )}
                                  </ItemContent>
                                </ItemButton>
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
                              {referenceNotice?.path === entry.path && (
                                <FieldDescription role="status">{referenceNotice.message}</FieldDescription>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                      {state.tree.entries.length === 0 && <FieldDescription>此目录为空。</FieldDescription>}
                      {state.tree.entries.length > 0 && !matchingEntries?.length && (
                        <FieldDescription>已加载条目中没有匹配文件。</FieldDescription>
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
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <h3 className="min-w-0 wrap-anywhere">{fixedPath ?? state.preview?.path}</h3>
                  {!fixedPath && onPinFile && state.preview && (
                    <Button type="button" size="sm" variant="outline" onClick={() => onPinFile(state.preview!.path)}>
                      固定文件
                    </Button>
                  )}
                </div>
              )}
              {state.loading.size > 0 && <FieldDescription role="status">正在读取…</FieldDescription>}
              {state.error && <FormError>{state.error}</FormError>}
              {state.fileMissing ? (
                <FieldDescription role="status">此文件已删除或移走。</FieldDescription>
              ) : (
                state.fileError && <FormError>{state.fileError}</FormError>
              )}
              {state.file?.kind === "text" && (
                <TextPreview key={state.file.path} label="文件内容" text={state.file.text || "（空文件）"} />
              )}
              {state.file?.kind === "image" && (
                <figure className="grid min-w-0 grid-cols-1 gap-2">
                  <img
                    className="block h-auto max-w-full"
                    src={`data:${state.file.mimeType};base64,${state.file.data}`}
                    alt={`${state.file.path} 预览`}
                  />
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
                  {imageNotice && <FieldDescription role="status">{imageNotice}</FieldDescription>}
                  <figcaption>
                    <FieldDescription>{state.file.bytes.toLocaleString()} 字节</FieldDescription>
                  </figcaption>
                </figure>
              )}
            </>
          )}
          {live && tab === "git" && (
            <>
              <FieldDescription>按文件原文比较，不应用仓库的过滤或换行转换。</FieldDescription>
              {state.git &&
                (!state.git.available ? (
                  <p>当前目录不是 Git 仓库。</p>
                ) : (
                  <>
                    <p className="wrap-anywhere">
                      {state.git.branch ?? "未命名分支"}
                      {state.git.head ? ` · ${state.git.head.slice(0, 8)}` : " · 尚无提交"}
                    </p>
                    {state.git.partial && (
                      <FieldDescription role="status">仅显示部分结果；未核对项不表示没有修改。</FieldDescription>
                    )}
                    {state.git.diagnostics.map((text, index) => (
                      <FieldDescription key={index}>{text}</FieldDescription>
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
                            <ul className="space-y-1">
                              {changes.map((change) => (
                                <li key={change.path}>
                                  <ItemButton
                                    size="compact"
                                    title={change.path}
                                    data-selected={state.diff?.path === change.path && state.diff.kind === kind}
                                    onClick={() => void client.diff(change.path, kind)}
                                  >
                                    <ItemContent>
                                      <ItemTitle>{change.path}</ItemTitle>
                                      <ItemDescription>{changeLabels[change[kind]!]}</ItemDescription>
                                    </ItemContent>
                                  </ItemButton>
                                  {kind === "working" && change.warning && (
                                    <FieldDescription>{change.warning}</FieldDescription>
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
              <FieldDescription>按当前分支显示提交，变更与首个父提交比较。</FieldDescription>
              {state.history && (
                <>
                  <ul className="space-y-1">
                    {state.history.commits.map((commit) => (
                      <li key={commit.id}>
                        <ItemButton
                          size="compact"
                          title={commit.subject || "（无标题）"}
                          onClick={() => void client.commit(commit.id)}
                          aria-pressed={state.commit?.commit === commit.id}
                          data-selected={state.commit?.commit === commit.id}
                        >
                          <ItemContent>
                            <ItemTitle>{commit.subject || "（无标题）"}</ItemTitle>
                            <ItemDescription>
                              {commit.id.slice(0, 8)} · {commit.author} ·{" "}
                              {new Date(commit.timestamp * 1000).toLocaleString()}
                            </ItemDescription>
                          </ItemContent>
                        </ItemButton>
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
                  <ul className="space-y-1">
                    {state.commit.changes.map((change) => (
                      <li key={change.path}>
                        <ItemButton
                          size="compact"
                          title={change.path}
                          data-selected={
                            state.diff?.path === change.path &&
                            state.diff.kind === "commit" &&
                            state.diff.commit === state.commit?.commit
                          }
                          onClick={() => void client.diff(change.path, "commit", state.commit!.commit)}
                        >
                          <ItemContent>
                            <ItemTitle>{change.path}</ItemTitle>
                            <ItemDescription>{changeLabels[change.kind]}</ItemDescription>
                          </ItemContent>
                        </ItemButton>
                      </li>
                    ))}
                  </ul>
                  {state.commit.changes.length === 0 && <p>此提交在所选范围内没有变更。</p>}
                </section>
              )}
            </>
          )}
          {live && tab !== "files" && state.loading.size > 0 && (
            <FieldDescription role="status">正在读取…</FieldDescription>
          )}
          {live && tab !== "files" && state.error && <FormError>{state.error}</FormError>}
          {live && tab !== "files" && state.diff && (
            <section>
              <h3 className="min-w-0 wrap-anywhere">{state.diff.path}</h3>
              {state.diff.diagnostic && <FieldDescription>{state.diff.diagnostic}</FieldDescription>}
              {!state.diff.binary && (
                <TextPreview
                  key={JSON.stringify([state.diff.kind, state.diff.commit, state.diff.path])}
                  label="Git 差异"
                  text={state.diff.text || "没有文本差异。"}
                />
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
