import { BlockPageSidebar } from "../components/ui/page-sidebar";
import { ChevronDown, ChevronRight, FileText, Folder, FolderOpen, Plus, Trash2, RefreshCw, X } from "lucide-react";
import { MultiFilterBar, type FilterDimension } from "../components/multi-filter-bar";
import { IconButton } from "../components/ui/icon-button";
import { ManagementContent, ManagementLayout, ManagementNavigation } from "../components/ui/management";
import { PanelHeader } from "../components/ui/panel";
import { ItemButton, ItemContent, ItemDescription, ItemTitle } from "../components/ui/item";
import { FieldDescription } from "../components/ui/field-description";
import { EmptyState, FormError } from "../components/ui/status";
import {
  Confirmation,
  ConfirmationActions,
  ConfirmationDisclosure,
  ConfirmationSummary,
} from "../components/ui/confirmation";
import { NavigationRow } from "../navigation/row";
import { OpenTabMenu } from "../components/open-tab-menu";
import { useWorkbenchClients } from "../clients-context";
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { firstKnowledgeMatch, knowledgeFolder, type Conversation } from "@cwb/runtime-core";
import { ConversationReferenceChoice } from "./path-references/tree-choice";
import { DocumentMarkdown } from "../components/ui/document-markdown";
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
  navigationActive = true,
  onServiceCheck,
  deviceLabel,
  flow = false,
  headingLevel = 1,
  pinTargets,
  referenceTargets,
  onOpenDocument,
  onDocumentTitle,
  preparePresentation,
}: {
  deviceLabel?: string;
  flow?: boolean;
  pinTargets?: KnowledgePinTargets;
  referenceTargets?: KnowledgeReferenceTargets;
  onOpenDocument?(id: string): void;
  onDocumentTitle?(title: string, entity?: string): void;
  preparePresentation?: () => Promise<() => void>;
  headingLevel?: 1 | 2;
  client: KnowledgeClient;
  ready: boolean;
  navigationActive?: boolean;
  onServiceCheck: () => void;
}) {
  const Heading = headingLevel === 1 ? "h1" : "h2",
    Subheading = headingLevel === 1 ? "h2" : "h3";
  const queryId = useId();
  const [trash, showTrash] = useState(false);
  const [expandedDocument, expandDocument] = useState<string>();
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const expanded = expandedDocument !== undefined && expandedDocument === state.selectedId;
  const blockSidebar = useContext(BlockPageSidebar);
  useLayoutEffect(() => {
    if (expanded && navigationActive) return blockSidebar?.("knowledge");
  }, [expanded, navigationActive, blockSidebar]);
  const content = useRef<HTMLDivElement>(null);
  const trashButton = useRef<HTMLButtonElement>(null);
  const reveal = useRef(false);
  useLayoutEffect(() => {
    if (content.current) {
      content.current.scrollTop = 0;
      if (flow && reveal.current) content.current.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
    reveal.current = false;
  }, [state.selectedId, trash, flow]);
  const openDocument = (id: string, query?: string) => {
    reveal.current = true;
    showTrash(false);
    client.select(id, query);
  };
  useEffect(() => {
    if (!ready) return;
    const stop = client.start();
    const focus = () => void client.refresh("background");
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
    <section className={`flex min-h-0 min-w-0 flex-col @container/management ${flow ? "h-120 flex-none" : "h-full"}`}>
      <ManagementLayout
        className={
          expanded
            ? "grid-cols-1 @max-management-narrow/management:grid-rows-[minmax(0,1fr)]"
            : "@min-management-narrow/management:grid-cols-[var(--detail-workspace-columns)]"
        }
      >
        <ManagementNavigation
          pageSidebar="knowledge"
          className={expanded ? "hidden" : "relative flex flex-col gap-2"}
          aria-label="知识库文档列表"
          hidden={expanded}
        >
          <div className="grid min-w-0 shrink-0 grid-cols-1 gap-2">
            <PanelHeader className="@max-management-narrow/management:sr-only">
              <Heading>{deviceLabel ? `${deviceLabel}的知识库` : "知识库"}</Heading>
              <FieldDescription>{deviceLabel ? "此设备独立保存" : "当前执行设备的全局知识库"}</FieldDescription>
            </PanelHeader>
            <MultiFilterBar
              label="筛选知识库"
              compact
              clearInHeader
              dimensions={dimensions}
              clear={state.pinFilters ? () => client.filterPins() : undefined}
              preparePresentation={preparePresentation}
            >
              <form
                role="search"
                className="relative flex min-w-0 flex-1 items-center gap-1"
                aria-label="搜索知识库"
                onSubmit={(event) => {
                  event.preventDefault();
                  client.search();
                }}
              >
                <Label className="sr-only" htmlFor={queryId}>
                  关键词
                </Label>
                <Input
                  className="min-w-0 flex-1"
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
                  <IconButton size="icon-sm" icon={<X />} label="清除搜索" onClick={() => client.clearSearch()} />
                )}
              </form>
            </MultiFilterBar>
          </div>
          <div
            className="flex min-h-16 min-w-0 flex-1 flex-col gap-2 overflow-y-auto px-1.5 @max-management-narrow/management:shrink-0 @max-management-narrow/management:max-h-[var(--management-nav-max-height)]"
            role="region"
            aria-label="知识库文档结果"
          >
            <KnowledgeFolders
              folders={!state.query && !state.pinFilters ? (state.listing?.folders ?? []) : []}
              folder={state.query || state.pinFilters ? undefined : state.folder}
              select={(folder) => {
                showTrash(false);
                client.openFolder(folder);
              }}
              onCreate={() => {
                reveal.current = true;
                showTrash(false);
                client.createDraft();
              }}
              ready={ready}
            />
            <PanelHeader
              actions={
                <IconButton
                  size="icon-sm"
                  icon={<RefreshCw />}
                  label="重新读取"
                  disabled={!ready}
                  onClick={() => void client.refresh()}
                />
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
            <FieldDescription role="status">
              {state.loadingList
                ? "正在读取文档…"
                : state.listing
                  ? `${state.listing.matched} 篇匹配，共 ${state.listing.total} 篇可读文档`
                  : ready
                    ? "准备读取知识库"
                    : "连接服务后可读取知识库"}
            </FieldDescription>
            {state.error && <FormError>{state.error}</FormError>}
            <ul className="grid min-w-0 grid-cols-1 gap-1">
              {pendingDrafts.map((item) => (
                <li key={item.id}>
                  <ItemButton
                    size="compact"
                    aria-current={!trash && state.selectedId === item.id ? "page" : undefined}
                    onClick={() => openDocument(item.id)}
                  >
                    <FileText aria-hidden className="size-4 shrink-0" />
                    <ItemContent>
                      <ItemTitle>
                        {item.text.trim().split("\n")[0].replace(/^#\s+/, "").slice(0, 60) || "新文档"} · 未创建
                      </ItemTitle>
                    </ItemContent>
                  </ItemButton>
                </li>
              ))}
              {state.listing?.documents.map((document) => {
                const cached = state.drafts.get(document.id),
                  dirty = cached?.base && cached.text !== cached.base.text;
                const row = (
                  <ItemButton
                    size="compact"
                    aria-current={!trash && state.selectedId === document.id ? "page" : undefined}
                    onClick={() => openDocument(document.id, state.query || undefined)}
                  >
                    <FileText aria-hidden className="size-4 shrink-0" />
                    <ItemContent>
                      <ItemTitle title={document.title}>{document.title}</ItemTitle>
                      {dirty && <ItemDescription>未保存</ItemDescription>}
                      {(state.query || (state.pinFilters && knowledgeFolder(document.id))) && (
                        <ItemDescription>
                          <span className="min-w-0 truncate" title={`${document.id}.md`}>
                            {state.query ? `${document.id}.md` : knowledgeFolder(document.id)}
                          </span>
                        </ItemDescription>
                      )}
                      <ItemDescription>
                        <span className="min-w-0 line-clamp-2" title={document.excerpt || undefined}>
                          {document.excerpt || "空白文档"}
                        </span>
                      </ItemDescription>
                    </ItemContent>
                  </ItemButton>
                );
                return (
                  <li key={document.id}>
                    {onOpenDocument ? <OpenTabMenu open={() => onOpenDocument(document.id)}>{row}</OpenTabMenu> : row}
                  </li>
                );
              })}
            </ul>
            {state.listing?.matched === 0 && !state.loadingList && (
              <FieldDescription>
                {state.query || state.pinFilters ? "没有匹配的文档。" : "还没有可读文档，可以新建一篇。"}
              </FieldDescription>
            )}
            {state.listing && (state.offset > 0 || state.listing.hasMore) && (
              <div className="flex flex-wrap items-center justify-between gap-2">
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
              <ConfirmationDisclosure>
                <ConfirmationSummary>{state.listing.diagnostics.length} 项文件诊断</ConfirmationSummary>
                <Confirmation>
                  <FieldDescription>不可读文档不参与搜索，其他文档仍可使用。</FieldDescription>
                  <ul>
                    {state.listing.diagnostics.map((item, index) => (
                      <li key={`${item.name}-${index}`}>
                        <strong>{item.name}</strong>
                        <p>{item.error}</p>
                      </li>
                    ))}
                  </ul>
                </Confirmation>
              </ConfirmationDisclosure>
            )}
          </div>
          <div className="flex shrink-0">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              ref={trashButton}
              disabled={!ready}
              onClick={() => {
                reveal.current = true;
                showTrash(!trash);
              }}
              aria-expanded={trash}
              aria-pressed={trash}
            >
              <Trash2 aria-hidden /> 回收站
            </Button>
          </div>
        </ManagementNavigation>
        <ManagementContent fullWidth={expanded} ref={content}>
          {trash && !expanded && (
            <KnowledgeHistoryPanel
              client={client}
              ready={ready}
              close={() => {
                showTrash(false);
                trashButton.current?.focus();
              }}
            />
          )}
          <div hidden={trash && !expanded}>
            {state.documentError && <FormError>{state.documentError}</FormError>}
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
              <EmptyState title={<Subheading>选择一篇文档</Subheading>}>
                选择文档浏览，或新建 Markdown 文档开始记录。不自动加入 Agent 上下文，也不自动同步。
              </EmptyState>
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
    <ul className="grid min-w-0 grid-cols-1 gap-1 ps-3">
      {(children.get(parent) ?? []).map((path) => {
        const name = path.split("/").at(-1);
        const expanded = !collapsed.has(path);
        return (
          <li key={path}>
            <div className="flex min-w-0 items-center gap-1">
              {children.has(path) && (
                <IconButton
                  size="icon-sm"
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
              <NavigationRow
                icon={
                  path === folder ? (
                    <FolderOpen className="size-4 shrink-0" aria-hidden />
                  ) : (
                    <Folder className="size-4 shrink-0" aria-hidden />
                  )
                }
                primary={name ?? path}
                title={path}
                className="min-w-0 flex-1"
                data-selected={path === folder}
                aria-current={path === folder ? "location" : undefined}
                onClick={() => select(path)}
              />
            </div>
            {expanded && children.has(path) && tree(path)}
          </li>
        );
      })}
    </ul>
  );
  return (
    <nav className="grid min-w-0 grid-cols-1 gap-1" aria-label="知识库文件夹">
      <PanelHeader
        actions={<IconButton size="icon-sm" icon={<Plus />} label="新建文档" disabled={!ready} onClick={onCreate} />}
      >
        <NavigationRow
          icon={<Folder className="size-4 shrink-0" aria-hidden />}
          primary="知识库根目录"
          className="min-w-0 flex-1"
          data-selected={folder === ""}
          aria-current={folder === "" ? "location" : undefined}
          onClick={() => select("")}
        />
      </PanelHeader>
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
  const historyToggle = useRef<HTMLButtonElement>(null);
  const closeHistory = () => {
    setShowHistory(false);
    historyToggle.current?.focus();
  };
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
      className="grid min-w-0 grid-cols-1 gap-3 wrap-anywhere"
      onKeyDown={(event) => {
        if (expanded && event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          onExpand(false);
        }
      }}
    >
      <PanelHeader
        className="flex-wrap @max-field-horizontal:flex-col @max-field-horizontal:items-start"
        actions={
          <div role="group" aria-label="文档查看方式" className="flex flex-wrap items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              aria-pressed={draft.mode === "read"}
              onClick={() => client.mode("read")}
            >
              浏览
            </Button>
            <Button
              type="button"
              variant="ghost"
              aria-pressed={draft.mode === "preview"}
              onClick={() => client.mode("preview")}
            >
              预览草稿
            </Button>
            <Button
              type="button"
              variant="ghost"
              aria-pressed={draft.mode === "edit"}
              onClick={() => client.mode("edit")}
            >
              编辑
            </Button>
            <Button
              type="button"
              variant="ghost"
              aria-pressed={draft.mode === "split"}
              onClick={() => client.mode("split")}
            >
              分屏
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
          <FieldDescription>
            {draft.saving ? "正在保存…" : dirty ? (draft.base ? "有未保存的修改" : "尚未创建") : "已保存到当前设备"}
          </FieldDescription>
        </div>
      </PanelHeader>
      {(draft.base || (pins && pinTargets)) && (
        <ConfirmationDisclosure>
          <ConfirmationSummary>文档信息</ConfirmationSummary>
          <Confirmation>
            {draft.base && <FieldDescription>来源：{draft.base.path}</FieldDescription>}
            {known?.historyKey && known.version && (
              <>
                <Button
                  type="button"
                  variant="outline"

                  size="sm"
                  className="self-start"
                  ref={historyToggle}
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
                    close={closeHistory}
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
          </Confirmation>
        </ConfirmationDisclosure>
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
          <Button
            className="justify-self-start"
            type="button"
            variant="outline"
            size="sm"
            onClick={() => chooseReference(true)}
          >
            引用到会话
          </Button>
        ))}
      {loading && <FieldDescription role="status">正在核对最新文件…</FieldDescription>}
      {draft.error && <FormError>{draft.error}</FormError>}
      {draft.notice && <FieldDescription role="status">{draft.notice}</FieldDescription>}
      {draft.submitted && (
        <Confirmation role="status">
          <p>原提交结果未确认。当前草稿已保留，核对前不会重复提交。</p>
          <ConfirmationActions>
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
          </ConfirmationActions>
        </Confirmation>
      )}
      {draft.latest && !editing && (
        <Confirmation>
          <p role="status">文件已变化，草稿已保留。请比较后选择保存基线。</p>
          <Label htmlFor={latestId}>文件中的最新内容</Label>
          <Textarea variant="mono" id={latestId} value={draft.latest.text} readOnly rows={6} />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={() => client.useLatest(false)}>
              使用文件内容
            </Button>
            <Button type="button" variant="outline" onClick={() => client.mode("edit")}>
              编辑与合并
            </Button>
          </div>
        </Confirmation>
      )}
      {!editing ? (
        <DocumentMarkdown
          ref={preview}
          role="region"
          aria-label="文档预览"
          text={readingText}
          headingOffset={headingLevel - 1}
          selectedLine={selectedLine}
        />
      ) : (
        <form
          className="grid min-w-0 grid-cols-1 gap-3"
          aria-label="编辑知识库文档"
          onSubmit={(event) => {
            event.preventDefault();
            void client.save().finally(onServiceCheck);
          }}
        >
          {draft.latest && <p role="status">文件已变化。可以核对磁盘内容并编辑草稿。</p>}
          <div
            className={
              draft.latest || draft.mode === "split"
                ? "grid min-w-0 grid-cols-1 items-start gap-3 @min-detail-standard:grid-cols-2"
                : "grid min-w-0 grid-cols-1"
            }
          >
            <div className="grid min-w-0 grid-cols-1 content-start gap-2">
              <Label htmlFor={markdownId}>Markdown 内容</Label>
              <Textarea
                variant="mono"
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
              <div className="min-w-0 overflow-auto max-h-[65dvh]" role="region" aria-label="文档预览">
                <DocumentMarkdown text={draft.text} headingOffset={headingLevel - 1} />
              </div>
            )}
            {draft.latest && (
              <div className="grid min-w-0 grid-cols-1 content-start gap-2">
                <Label htmlFor={latestId}>文件中的最新内容</Label>
                <Textarea variant="mono" id={latestId} value={draft.latest.text} readOnly rows={18} />
              </div>
            )}
          </div>
          {draft.latest && (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" onClick={() => client.useLatest(false)}>
                使用文件内容
              </Button>
              <Button type="button" variant="outline" onClick={() => client.useLatest(true)}>
                已比较，保留草稿
              </Button>
            </div>
          )}
          <FieldDescription id={`${markdownId}-hint`}>
            标题取正文中的第一个一级标题。保存遇到外部修改时会保留草稿供比较。
          </FieldDescription>
          <div className="flex justify-end">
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
