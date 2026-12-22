import { colorClasses } from "../components/ui/color-classes";
import { ChevronDown, ChevronRight, FileText, Folder, FolderOpen, Plus, Trash2 } from "lucide-react";
import { MultiFilterBar, type FilterDimension } from "../components/multi-filter-bar";
import { IconButton } from "../components/ui/icon-button";
import { ManagementContent, ManagementLayout, ManagementNavigation } from "../components/ui/management";
import { PanelHeader } from "../components/ui/panel";
import { OpenTabMenu } from "../components/open-tab-menu";
import { useWorkbenchClients } from "../clients-context";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { firstKnowledgeMatch, knowledgeFolder, type Conversation } from "@cwb/runtime-core";
import "./knowledge/knowledge.css";
import { ConversationReferenceChoice } from "./path-references/tree-choice";
import { MarkdownContent } from "../components/markdown-content";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Textarea } from "../components/ui/textarea";
import { KnowledgePinControls, type KnowledgePinTargets } from "./knowledge/pin-controls";
import { KnowledgeHistoryPanel } from "./knowledge/history-panel";
import { KnowledgeClient, type KnowledgeDraft } from "./knowledge/client";
export interface KnowledgeReferenceTargets {
  conversations: readonly Conversation[];
  add(conversationId: string, path: string): boolean;
  open(conversationId: string): void;
}
export function KnowledgePage({
  client,
  ready,
  onServiceCheck,
  deviceLabel,
  headingLevel = 1,
  pinTargets,
  referenceTargets,
  onOpenDocument,
  onDocumentTitle,
  preparePresentation,
}: {
  deviceLabel?: string;
  pinTargets?: KnowledgePinTargets;
  referenceTargets?: KnowledgeReferenceTargets;
  onOpenDocument?(id: string): void;
  onDocumentTitle?(title: string, entity?: string): void;
  preparePresentation?: () => Promise<() => void>;
  headingLevel?: 1 | 2;
  client: KnowledgeClient;
  ready: boolean;
  onServiceCheck: () => void;
}) {
  const Heading = headingLevel === 1 ? "h1" : "h2",
    Subheading = headingLevel === 1 ? "h2" : "h3";
  const queryId = useId();
  const [trash, showTrash] = useState(false);
  const [expandedDocument, expandDocument] = useState<string>();
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const expanded = expandedDocument !== undefined && expandedDocument === state.selectedId;
  useEffect(() => {
    if (!ready) return;
    const stop = client.start();
    const focus = () => void client.refresh();
    window.addEventListener("focus", focus);
    return () => {
      window.removeEventListener("focus", focus);
      stop();
    };
  }, [client, ready]);
  const draft = state.selectedId ? state.drafts.get(state.selectedId) : undefined;
  const documentTitle =
    draft?.base?.title ?? state.listing?.documents.find((doc) => doc.id === state.selectedId)?.title;
  useEffect(() => {
    if (ready)
      onDocumentTitle?.(
        documentTitle || (state.selectedId ? "新文档" : "知识库"),
        documentTitle ? state.selectedId : undefined,
      );
  }, [documentTitle, onDocumentTitle, ready, state.selectedId]);
  const pendingDrafts = [...state.drafts.values()].filter(
    (item) =>
      !state.query &&
      !state.pinFilters &&
      knowledgeFolder(item.id) === state.folder &&
      !item.base &&
      !state.listing?.documents.some((document) => document.id === item.id),
  );
  const dimensions: FilterDimension[] = [
    {
      label: "全局固定",
      shortLabel: "全局",
      options: [{ value: "yes", label: "已固定到全局" }],
      selected: state.pinFilters?.pinGlobal ? ["yes"] : [],
      onChange: (values) => client.filterPins({ ...state.pinFilters, pinGlobal: values.length ? "yes" : undefined }),
    },
    ...(pinTargets
      ? (["projects", "agents"] as const).map((type): FilterDimension => {
          const key = type === "projects" ? "pinProjects" : "pinAgents";
          return {
            label: type === "projects" ? "项目" : "Agent",
            options: pinTargets[type].map(({ id, name }) => ({ value: id, label: name ?? id })),
            selected: state.pinFilters?.[key]?.split(",") ?? [],
            onChange: (values) =>
              client.filterPins({ ...state.pinFilters, [key]: values.length ? values.join(",") : undefined }),
          };
        })
      : []),
  ];
  return (
    <section className={`knowledge-page @container/management${expanded ? " knowledge-page-expanded" : ""}`}>
      <ManagementLayout className="knowledge-layout">
        <ManagementNavigation className="knowledge-library" aria-label="知识库文档列表" hidden={expanded}>
          <div className="knowledge-library-scroll">
            <PanelHeader>
              <Heading>{deviceLabel ? `${deviceLabel}的知识库` : "知识库"}</Heading>
              <p className="field-hint">{deviceLabel ? "此设备独立保存" : "当前执行设备的全局知识库"}</p>
            </PanelHeader>
            <div role="search" aria-label="搜索知识库">
              <form
                className="knowledge-search"
                aria-label="搜索知识库"
                onSubmit={(event) => {
                  event.preventDefault();
                  client.search();
                }}
              >
                <Label htmlFor={queryId}>关键词</Label>
                <Input
                  type="search"
                  id={queryId}
                  name="query"
                  maxLength={200}
                  value={state.searchDraft}
                  onChange={(event) => client.setSearchDraft(event.target.value)}
                  placeholder="搜索标题和正文"
                />
                <Button type="submit" variant="outline" size="sm" disabled={!ready}>
                  搜索
                </Button>
                {state.query && (
                  <Button
                    type="button"
                    className="knowledge-clear-search"
                    variant="ghost"

                    size="sm"
                    onClick={() => client.clearSearch()}
                  >
                    清除搜索
                  </Button>
                )}
              </form>
            </div>
            <div className="knowledge-filter-section">
              <MultiFilterBar
                label="筛选知识库"
                clearInHeader
                dimensions={dimensions}
                clear={state.pinFilters ? () => client.filterPins() : undefined}
                preparePresentation={preparePresentation}
              />
            </div>
            <KnowledgeFolders
              folders={!state.query && !state.pinFilters ? (state.listing?.folders ?? []) : []}
              folder={state.query || state.pinFilters ? undefined : state.folder}
              select={(folder) => {
                showTrash(false);
                client.openFolder(folder);
              }}
              onCreate={() => {
                showTrash(false);
                client.createDraft();
              }}
              ready={ready}
            />
            <PanelHeader
              actions={
                <Button
                  type="button"
                  variant="ghost"

                  size="sm"
                  disabled={!ready}
                  onClick={() => void client.refresh()}
                >
                  重新读取
                </Button>
              }
            >
              <h2>
                {state.query
                  ? "搜索结果"
                  : state.pinFilters
                    ? "筛选结果"
                    : state.folder
                      ? state.folder.split("/").at(-1)
                      : "文档"}
              </h2>
            </PanelHeader>
            <p role="status" className="field-hint">
              {state.loadingList
                ? "正在读取文档…"
                : state.listing
                  ? `${state.listing.matched} 篇匹配，共 ${state.listing.total} 篇可读文档`
                  : ready
                    ? "准备读取知识库"
                    : "连接服务后可读取知识库"}
            </p>
            {state.error && (
              <p role="alert" className="form-error">
                {state.error}
              </p>
            )}
            <ul className="knowledge-documents">
              {pendingDrafts.map((item) => (
                <li key={item.id}>
                  <Button
                    type="button"
                    variant={state.selectedId === item.id ? "secondary" : "ghost"}
                    onClick={() => {
                      showTrash(false);
                      client.select(item.id);
                    }}
                  >
                    {item.text.trim().split("\n")[0].replace(/^#\s+/, "").slice(0, 60) || "新文档"} · 未创建
                  </Button>
                </li>
              ))}
              {state.listing?.documents.map((document) => {
                const cached = state.drafts.get(document.id),
                  dirty = cached?.base && cached.text !== cached.base.text;
                const row = (
                  <button
                    type="button"
                    className={`knowledge-document-link ${colorClasses.selected} ${state.selectedId === document.id ? "selected" : ""}`}
                    onClick={() => {
                      showTrash(false);
                      client.select(document.id, state.query || undefined);
                    }}
                  >
                    <strong>
                      <FileText aria-hidden />
                      {document.title}
                    </strong>
                    {dirty && <span className="knowledge-unsaved">未保存</span>}
                    {(state.query || (state.pinFilters && knowledgeFolder(document.id))) && (
                      <span className="knowledge-result-path" title={`${document.id}.md`}>
                        {state.query ? `${document.id}.md` : knowledgeFolder(document.id)}
                      </span>
                    )}
                    <span>{document.excerpt || "空白文档"}</span>
                  </button>
                );
                return (
                  <li key={document.id}>
                    {onOpenDocument ? <OpenTabMenu open={() => onOpenDocument(document.id)}>{row}</OpenTabMenu> : row}
                  </li>
                );
              })}
            </ul>
            {state.listing?.matched === 0 && !state.loadingList && (
              <p className="field-hint">
                {state.query || state.pinFilters ? "没有匹配的文档。" : "还没有可读文档，可以新建一篇。"}
              </p>
            )}
            {state.listing && (state.offset > 0 || state.listing.hasMore) && (
              <div className="knowledge-pagination">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"

                  disabled={!ready || state.offset === 0 || state.loadingList}
                  onClick={() => client.page(state.offset - 20)}
                >
                  上一页
                </Button>
                <span>{Math.floor(state.offset / 20) + 1}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"

                  disabled={!ready || !state.listing.hasMore || state.loadingList}
                  onClick={() => client.page(state.offset + 20)}
                >
                  下一页
                </Button>
              </div>
            )}
            {!!state.listing?.diagnostics.length && (
              <details className="knowledge-diagnostics">
                <summary>{state.listing.diagnostics.length} 项文件诊断</summary>
                <p className="field-hint">不可读文档不参与搜索，其他文档仍可使用。</p>
                <ul>
                  {state.listing.diagnostics.map((item, index) => (
                    <li key={`${item.name}-${index}`}>
                      <strong>{item.name}</strong>
                      <p>{item.error}</p>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
          <div className="knowledge-trash-footer">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!ready}
              onClick={() => showTrash(!trash)}
              aria-expanded={trash}
            >
              <Trash2 aria-hidden /> 回收站
            </Button>
          </div>
        </ManagementNavigation>
        <ManagementContent className="knowledge-document-pane">
          {trash && !expanded && <KnowledgeHistoryPanel client={client} ready={ready} close={() => showTrash(false)} />}
          <div hidden={trash && !expanded}>
            {state.documentError && (
              <p role="alert" className="form-error">
                {state.documentError}
              </p>
            )}
            {state.loadingDocument && !draft ? (
              <p role="status">正在读取内容…</p>
            ) : draft ? (
              <KnowledgeEditor
                key={draft.id}
                client={client}
                pinTargets={pinTargets}
                draft={draft}
                expanded={expanded}
                onExpand={(value) => expandDocument(value ? draft.id : undefined)}
                ready={ready}
                headingLevel={headingLevel === 1 ? 2 : 3}
                loading={state.loadingDocument}
                match={state.match?.id === draft.id ? state.match : undefined}
                referenceTargets={ready ? referenceTargets : undefined}
                onServiceCheck={onServiceCheck}
              />
            ) : (
              <div className="knowledge-empty">
                <Subheading>选择一篇文档</Subheading>
                <p>选择文档浏览，或新建 Markdown 文档开始记录。</p>
                <p className="muted">不自动加入 Agent 上下文，也不自动同步。</p>
              </div>
            )}
          </div>
        </ManagementContent>
      </ManagementLayout>
    </section>
  );
}
function KnowledgeFolders({
  folders,
  folder,
  select,
  onCreate,
  ready,
}: {
  folders: readonly string[];
  folder?: string;
  select(folder: string): void;
  onCreate(): void;
  ready: boolean;
}) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const children = new Map<string, string[]>();
  for (const path of folders) {
    const parent = knowledgeFolder(path);
    const entries = children.get(parent) ?? [];
    entries.push(path);
    children.set(parent, entries);
  }
  const tree = (parent: string) => (
    <ul>
      {(children.get(parent) ?? []).map((path) => {
        const name = path.split("/").at(-1);
        const expanded = !collapsed.has(path);
        return (
          <li key={path}>
            <div className="knowledge-folder-row">
              {children.has(path) && (
                <IconButton
                  size="sm"
                  className="knowledge-folder-toggle"
                  icon={expanded ? <ChevronDown /> : <ChevronRight />}
                  label={`${expanded ? "收起" : "展开"} ${name}`}
                  aria-expanded={expanded}
                  onClick={() =>
                    setCollapsed((current) => {
                      const next = new Set(current);
                      if (next.has(path)) next.delete(path);
                      else next.add(path);
                      return next;
                    })
                  }
                />
              )}
              <button
                type="button"
                className={colorClasses.current}
                aria-current={path === folder ? "location" : undefined}
                onClick={() => select(path)}
              >
                {path === folder ? <FolderOpen aria-hidden /> : <Folder aria-hidden />}
                {name}
              </button>
            </div>
            {expanded && children.has(path) && tree(path)}
          </li>
        );
      })}
    </ul>
  );
  return (
    <nav className="knowledge-folders" aria-label="知识库文件夹">
      <div className="knowledge-root-row">
        <button
          type="button"
          className={colorClasses.current}
          aria-current={folder === "" ? "location" : undefined}
          onClick={() => select("")}
        >
          <Folder aria-hidden /> 知识库根目录
        </button>
        <IconButton size="sm" icon={<Plus />} label="新建文档" disabled={!ready} onClick={onCreate} />
      </div>
      {tree("")}
    </nav>
  );
}
function KnowledgeEditor({
  client,
  draft,
  expanded,
  onExpand,
  ready,
  loading,
  match,
  pinTargets,
  referenceTargets,
  onServiceCheck,
  headingLevel = 2,
}: {
  client: KnowledgeClient;
  headingLevel?: 2 | 3;
  draft: KnowledgeDraft;
  expanded: boolean;
  onExpand(value: boolean): void;
  ready: boolean;
  loading: boolean;
  match?: { query: string };
  pinTargets?: KnowledgePinTargets;
  referenceTargets?: KnowledgeReferenceTargets;
  onServiceCheck: () => void;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const pins = draft.pins ?? draft.base?.pins;
  const dirty = !draft.base || draft.text !== draft.base.text;
  const markdownId = useId();
  const latestId = useId();
  const [choosingReference, chooseReference] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const editing = draft.mode === "edit" || draft.mode === "split";
  const known = draft.latest ?? draft.base;
  const preview = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const text = draft.mode === "read" ? (draft.latest?.text ?? draft.base?.text ?? draft.text) : draft.text;
  const title = draft.base?.title;
  const firstHeading = /^#[ \t]+([^\r\n]+)/.exec(text);
  // Retain the newline so search highlights and source line numbers keep their original offsets.
  const readingText =
    draft.mode === "read" && title && firstHeading?.[1]?.trim() === title ? text.slice(firstHeading[0].length) : text;
  const offset = draft.mode === "read" && match ? firstKnowledgeMatch(text, match.query) : -1;
  const selectedLine = offset >= 0 ? text.slice(0, offset).split(/\r\n?|\n/).length - 1 : undefined;
  useEffect(() => {
    if (!match || loading || draft.mode !== "read") return;
    const target =
      preview.current?.querySelector<HTMLElement>("[data-markdown-target]") ??
      (firstKnowledgeMatch(draft.latest?.title ?? draft.base?.title ?? "", match.query) >= 0 ? heading.current : null);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "center" });
  }, [match, loading, draft.mode, draft.base?.title, draft.latest?.title, selectedLine]);
  return (
    <section
      className="knowledge-editor"
      onKeyDown={(event) => {
        if (expanded && event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          onExpand(false);
        }
      }}
    >
      <PanelHeader
        className="knowledge-editor-header"
        actions={
          <div className="segmented-control">
            <Button
              type="button"
              variant={draft.mode === "read" ? "secondary" : "ghost"}
              aria-pressed={draft.mode === "read"}
              onClick={() => client.mode("read")}
            >
              浏览
            </Button>
            <Button
              type="button"
              variant={draft.mode === "preview" ? "secondary" : "ghost"}
              aria-pressed={draft.mode === "preview"}
              onClick={() => client.mode("preview")}
            >
              预览草稿
            </Button>
            <Button
              type="button"
              variant={draft.mode === "edit" ? "secondary" : "ghost"}
              aria-pressed={draft.mode === "edit"}
              onClick={() => client.mode("edit")}
            >
              编辑
            </Button>
            <Button
              type="button"
              variant={draft.mode === "split" ? "secondary" : "ghost"}
              aria-pressed={draft.mode === "split"}
              onClick={() => client.mode("split")}
            >
              左右分屏
            </Button>
            {(draft.mode !== "read" || expanded) && (
              <Button type="button" variant="ghost" aria-pressed={expanded} onClick={() => onExpand(!expanded)}>
                {expanded ? "退出全屏" : "全屏编辑"}
              </Button>
            )}
          </div>
        }
      >
        <div>
          <Heading tabIndex={-1} ref={heading}>
            {title ?? "新文档"}
          </Heading>
          <span className="field-hint">
            {draft.saving ? "正在保存…" : dirty ? (draft.base ? "有未保存的修改" : "尚未创建") : "已保存到当前设备"}
          </span>
        </div>
      </PanelHeader>
      {(draft.base || (pins && pinTargets)) && (
        <details className="knowledge-document-info">
          <summary>文档信息</summary>
          {draft.base && (
            <p className="knowledge-source">
              <span className="knowledge-source-label">来源：</span>
              <span>{draft.base.path}</span>
            </p>
          )}
          {known?.historyKey && known.version && (
            <>
              <Button
                type="button"
                variant="outline"

                size="sm"
                aria-expanded={showHistory}
                disabled={!ready || dirty || loading || !!draft.submitted}
                onClick={() => setShowHistory(!showHistory)}
              >
                版本与管理
              </Button>
              {showHistory && !dirty && (
                <KnowledgeHistoryPanel
                  key={known.historyKey}
                  client={client}
                  ready={ready && !loading}
                  current={{ key: known.historyKey, version: known.version, id: known.id }}
                  close={() => setShowHistory(false)}
                />
              )}
            </>
          )}
          {pins && pinTargets && (
            <KnowledgePinControls
              documentId={draft.id}
              pins={pins}
              targets={pinTargets}
              client={client}
              ready={ready}
            />
          )}
        </details>
      )}
      {draft.base &&
        draft.mode === "read" &&
        referenceTargets &&
        (choosingReference ? (
          <ConversationReferenceChoice
            label="添加知识库引用"
            detail={`${draft.id}.md`}
            candidates={referenceTargets.conversations}
            add={(id) => referenceTargets.add(id, `${draft.id}.md`)}
            close={() => chooseReference(false)}
            added={(target) => {
              chooseReference(false);
              referenceTargets.open(target.id);
            }}
          />
        ) : (
          <Button type="button" variant="outline" size="sm" onClick={() => chooseReference(true)}>
            引用到会话
          </Button>
        ))}
      {loading && (
        <p role="status" className="field-hint">
          正在核对最新文件…
        </p>
      )}
      {draft.error && (
        <p role="alert" className="form-error">
          {draft.error}
        </p>
      )}
      {draft.notice && (
        <p role="status" className="field-hint">
          {draft.notice}
        </p>
      )}
      {draft.submitted && (
        <div className="knowledge-conflict" role="status">
          <p>原提交结果未确认。当前草稿已保留，核对前不会重复提交。</p>
          <Button
            type="button"
            variant="outline"

            disabled={!ready || loading || draft.saving}
            onClick={() => void client.reconcile()}
          >
            只读核对原文档
          </Button>
          <Button
            type="button"
            variant="ghost"

            disabled={draft.saving}
            onClick={() => client.abandonUnknown()}
          >
            放弃此编辑（不撤销原提交）
          </Button>
        </div>
      )}
      {draft.latest && !editing && (
        <div className="knowledge-conflict">
          <p role="status">文件已变化，草稿已保留。请比较后选择保存基线。</p>
          <Label htmlFor={latestId}>文件中的最新内容</Label>
          <Textarea id={latestId} value={draft.latest.text} readOnly rows={6} />
          <div className="knowledge-view-actions">
            <Button type="button" variant="outline" onClick={() => client.useLatest(false)}>
              使用文件内容
            </Button>
            <Button type="button" variant="outline" onClick={() => client.mode("edit")}>
              编辑与合并
            </Button>
          </div>
        </div>
      )}
      {!editing ? (
        <div
          ref={preview}
          className={`knowledge-preview ${colorClasses.inlineCode}`}
          role="region"
          aria-label="文档预览"
        >
          <MarkdownContent
            text={readingText}
            headingOffset={headingLevel - 1}
            links={false}
            selectedLine={selectedLine}
          />
        </div>
      ) : (
        <form
          className="knowledge-edit-form"
          aria-label="编辑知识库文档"
          onSubmit={(event) => {
            event.preventDefault();
            void client.save().finally(onServiceCheck);
          }}
        >
          {draft.latest && <p role="status">文件已变化。可以核对磁盘内容并编辑左侧草稿。</p>}
          <div
            className={
              draft.latest ? "knowledge-compare" : draft.mode === "split" ? "knowledge-editor-split" : undefined
            }
          >
            <div>
              <Label htmlFor={markdownId}>Markdown 内容</Label>
              <Textarea
                id={markdownId}
                name="text"
                value={draft.text}
                onChange={(event) => client.edit(event.target.value)}
                maxLength={1_000_000}
                rows={18}
                aria-describedby={`${markdownId}-hint`}
              />
            </div>
            {!draft.latest && draft.mode === "split" && (
              <div className={`knowledge-preview ${colorClasses.inlineCode}`} role="region" aria-label="文档预览">
                <MarkdownContent text={draft.text} headingOffset={headingLevel - 1} links={false} />
              </div>
            )}
            {draft.latest && (
              <div>
                <Label htmlFor={latestId}>文件中的最新内容</Label>
                <Textarea id={latestId} value={draft.latest.text} readOnly rows={18} />
              </div>
            )}
          </div>
          {draft.latest && (
            <div className="knowledge-view-actions">
              <Button type="button" variant="outline" onClick={() => client.useLatest(false)}>
                使用文件内容
              </Button>
              <Button type="button" variant="outline" onClick={() => client.useLatest(true)}>
                已比较，保留草稿
              </Button>
            </div>
          )}
          <p id={`${markdownId}-hint`} className="field-hint">
            标题取正文中的第一个一级标题。保存遇到外部修改时会保留草稿供比较。
          </p>
          <div className="knowledge-save-actions">
            <Button
              type="submit"
              disabled={!ready || draft.saving || !!draft.submitted || !!draft.latest || !dirty || loading}
            >
              {draft.saving ? "正在保存…" : draft.base ? "保存修改" : "创建文档"}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedKnowledgePage({
  instanceId,
  documentId,
  tabId,
  ...props
}: Omit<import("react").ComponentProps<typeof KnowledgePage>, "client"> & {
  instanceId?: string;
  documentId?: string;
  tabId?: string;
}) {
  const clients = useWorkbenchClients();
  const client = clients.primaryKnowledge(instanceId, tabId);
  useEffect(() => {
    if (props.ready && documentId && client.getState().selectedId !== documentId) client.select(documentId);
  }, [client, documentId, props.ready]);
  return (
    <KnowledgePage
      key={JSON.stringify([instanceId, tabId])}
      preparePresentation={() => clients.browserClient.coverPresentation()}
      {...props}
      client={client}
    />
  );
}
