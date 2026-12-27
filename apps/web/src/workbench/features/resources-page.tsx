import { ConnectionNotice, FormError, ListStatus, EmptyState } from "../components/ui/status";
import { ManagementContent, ManagementLayout, ManagementNavigation } from "../components/ui/management";
import { BackButton } from "../components/ui/back-button";
import { PanelHeader } from "../components/ui/panel";
import { IconButton } from "../components/ui/icon-button";
import { RefreshCw } from "lucide-react";
import { useWorkbenchClients } from "../clients-context";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { DocumentMarkdown } from "../components/ui/document-markdown";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { Badge } from "../components/ui/badge";
import { ItemButton, ItemContent, ItemDescription, ItemTitle } from "../components/ui/item";
import { FieldDescription } from "../components/ui/field-description";
import { ConfirmationDisclosure, ConfirmationSummary } from "../components/ui/confirmation";
import { ResourceClient } from "./resources/client";
import { McpDetails } from "./resources/mcp-details";
import { ResourceEditor } from "./resources/editor";
import { McpImportSection } from "./resources/mcp-import";
import type { McpImportIntent } from "./resources/mcp-import-client";
import type { Agent } from "@cwb/runtime-core";
import type { AgentDocumentsClient } from "./agent-documents/client";
import { copyMessage } from "./traces/message-actions";
import { AgentPromptLibrary } from "./resources/agent-prompts";
const noAgents: readonly Agent[] = [];
export function ResourcesPage({
  client,
  ready,
  deviceLabel,
  flow = false,
  headingLevel = 1,
  mcpOriginals,
  instanceId,
  agents,
  documents,
  openSkillFolder,
}: {
  client: ResourceClient;
  ready: boolean;
  deviceLabel?: string;
  flow?: boolean;
  headingLevel?: 1 | 2;
  mcpOriginals?: readonly McpImportIntent[];
  instanceId?: string;
  agents?: readonly Agent[];
  documents?: AgentDocumentsClient;
  openSkillFolder?: (id: string) => Promise<void>;
}) {
  const Heading = headingLevel === 1 ? "h1" : "h2",
    Subheading = headingLevel === 1 ? "h2" : "h3";
  const [kind, setKind] = useState<"skill" | "mcp">(() => {
    const initial = client.getState();
    return initial.selected && initial.drafts.get(initial.selected)?.kind === "mcp" ? "mcp" : "skill";
  });
  const state = useSyncExternalStore(client.subscribe, client.getState),
    selectedDraft = state.selected ? state.drafts.get(state.selected) : undefined,
    draft = selectedDraft?.kind === kind ? selectedDraft : undefined,
    summary = client.summaries().find((item) => item.id === state.selected);
  const [view, setView] = useState<"resource" | "discovery" | "prompts" | "import">("resource");
  const imports = useSyncExternalStore(client.imports.subscribe, client.imports.getState);
  const content = useRef<HTMLDivElement>(null);
  const selectedRow = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const returning = useRef(false);
  const reveal = useRef(false);
  useLayoutEffect(() => {
    if (content.current) {
      content.current.scrollTop = 0;
      if (reveal.current && flow) content.current.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
    reveal.current = false;
    if (returning.current) {
      returning.current = false;
      (selectedRow.current ?? search.current)?.focus();
    }
  }, [view, kind, state.selected, flow]);
  const show = (next: typeof view) => {
    reveal.current = true;
    setView(next);
  };
  const chooseKind = (next: "skill" | "mcp") => {
    reveal.current = false;
    setKind(next);
    setView("resource");
  };
  const [queries, setQueries] = useState({ skill: "", mcp: "" });
  const registered = kind === "skill" ? state.skills : state.mcp;
  const keyword = queries[kind].trim().toLocaleLowerCase();
  const matching = registered.filter((item) => {
    const description = item.kind === "mcp" ? item.description : state.sources.get(item.id)?.description;
    return item.name.toLocaleLowerCase().includes(keyword) || !!description?.toLocaleLowerCase().includes(keyword);
  });
  useEffect(() => {
    const reload = () => {
      if (!ready) return;
      void client.refresh();
      const selected = client.getState().selected,
        item = selected ? client.getState().drafts.get(selected) : undefined;
      if (item?.kind === "skill" && item.revision) void client.loadSource(item.id);
    };
    reload();
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [client, ready]);
  const page = (
    <section
      className={`flex min-h-0 min-w-0 flex-col overflow-hidden @container/management ${flow ? "h-120 flex-none" : "h-full"}`}
    >
      <ManagementLayout>
        <ManagementNavigation pageSidebar="resources" className="flex flex-col gap-2" aria-label="登记资源">
          <PanelHeader
            actions={
              <IconButton
                icon={<RefreshCw />}
                label="重新读取资源库"
                disabled={!ready || state.loading}
                onClick={() => void client.refresh()}
              />
            }
          >
            <Heading>{deviceLabel ? `${deviceLabel}的资源库` : "资源库"}</Heading>
          </PanelHeader>
          <TabsList
            aria-label="资源类型"
            className="shrink-0 self-start"
            onClick={(event) => {
              if (view !== "resource" && (event.target as HTMLElement).closest('[role="tab"][aria-selected="true"]'))
                chooseKind(kind);
            }}
            onKeyDown={(event) => {
              if (
                view !== "resource" &&
                (event.key === "Enter" || event.key === " ") &&
                (event.target as HTMLElement).closest('[role="tab"][aria-selected="true"]')
              )
                chooseKind(kind);
            }}
          >
            <TabsTrigger value="skill">Skills</TabsTrigger>
            <TabsTrigger value="mcp">MCP</TabsTrigger>
          </TabsList>
          <TabsContent
            value={kind}
            tabIndex={-1}
            className="mt-0 flex min-w-0 flex-col gap-2 @min-management-narrow/management:flex-1 @max-management-narrow/management:shrink-0"
          >
            {kind === "skill" && (imports.unknown || imports.error || imports.readError) && (
              <FieldDescription role="status">MCP 导入有待核对或未完成事项，请切换 MCP 查看。</FieldDescription>
            )}
            <PanelHeader
              actions={
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!ready}
                  onClick={() => {
                    client.create(kind);
                    show("resource");
                  }}
                >
                  {kind === "skill" ? "登记 Skill" : "登记 MCP"}
                </Button>
              }
            >
              <Subheading>{kind === "skill" ? "已登记的 Skill" : "已登记的 MCP"}</Subheading>
            </PanelHeader>
            <Input
              ref={search}
              className="shrink-0"
              type="search"
              aria-label="筛选登记资源"
              placeholder="查找名称或简介"
              value={queries[kind]}
              onChange={(event) => setQueries({ ...queries, [kind]: event.target.value })}
            />
            <div
              role="region"
              aria-label="登记资源结果"
              className="flex min-h-16 min-w-0 flex-col gap-2 overflow-y-auto @min-management-narrow/management:flex-1 @max-management-narrow/management:shrink-0 @max-management-narrow/management:max-h-[var(--management-nav-max-height)]"
            >
              <ul className="grid min-w-0 grid-cols-1 gap-1">
                {matching.map((item) => {
                  const itemDraft = state.drafts.get(item.id);
                  return (
                    <li key={item.id}>
                      <ItemButton
                        size="compact"
                        ref={state.selected === item.id ? selectedRow : undefined}
                        aria-current={view === "resource" && state.selected === item.id ? "page" : undefined}
                        onClick={() => {
                          client.open(item);
                          show("resource");
                        }}
                      >
                        <ItemContent>
                          <ItemTitle title={item.name}>{item.name}</ItemTitle>
                          <ItemDescription>
                            <span className="shrink-0">
                              {item.kind === "skill" ? "目录引用" : item.transport === "stdio" ? "stdio" : "HTTP"}
                            </span>
                            {item.kind === "mcp" && item.description && (
                              <span className="min-w-0 truncate" title={item.description}>
                                {item.description}
                              </span>
                            )}
                          </ItemDescription>
                          {(itemDraft?.unknown || itemDraft?.error || itemDraft?.dirty) && (
                            <ItemDescription>
                              {itemDraft.unknown ? "需核对" : itemDraft.error ? "保存未完成" : "未保存"}
                            </ItemDescription>
                          )}
                        </ItemContent>
                      </ItemButton>
                    </li>
                  );
                })}
              </ul>
              {!matching.length && (
                <ListStatus
                  loading={state.loading}
                  failed={state.catalogRead[kind] === "failed"}
                  loaded={state.catalogRead[kind] === "ready"}
                  ready={ready}
                  empty={registered.length ? "没有匹配的登记" : "尚无登记"}
                />
              )}
              {[...state.drafts.values()].some((item) => item.kind === kind && !item.revision) && (
                <section>
                  <PanelHeader>
                    <Subheading>未完成草稿</Subheading>
                  </PanelHeader>
                  <ul className="grid min-w-0 grid-cols-1 gap-1">
                    {[...state.drafts.values()]
                      .filter((item) => item.kind === kind && !item.revision)
                      .map((item) => (
                        <li key={item.id}>
                          <ItemButton
                            size="compact"
                            ref={state.selected === item.id ? selectedRow : undefined}
                            aria-current={view === "resource" && state.selected === item.id ? "page" : undefined}
                            onClick={() => {
                              client.selectDraft(item.id);
                              show("resource");
                            }}
                          >
                            <ItemContent>
                              <ItemTitle title={item.name || undefined}>
                                {item.name ||
                                  `未命名 ${item.kind === "skill" ? "Skill" : `MCP · ${item.transport === "stdio" ? "stdio" : "HTTP"}`}`}
                                {item.unknown ? " · 需核对" : ""}
                              </ItemTitle>
                              {item.error && !item.unknown && <ItemDescription>保存未完成</ItemDescription>}
                            </ItemContent>
                          </ItemButton>
                        </li>
                      ))}
                  </ul>
                </section>
              )}
            </div>
            <nav aria-label="资源库辅助操作" className="grid min-w-0 shrink-0 grid-cols-1 gap-1">
              {kind === "mcp" && (
                <ItemButton
                  size="compact"
                  aria-current={view === "import" ? "page" : undefined}
                  onClick={() => show("import")}
                >
                  <ItemContent>
                    <ItemTitle>批量导入 MCP</ItemTitle>
                    {(imports.unknown ||
                      imports.error ||
                      imports.readError ||
                      imports.preview ||
                      imports.busy ||
                      imports.notice) && (
                      <ItemDescription>
                        {imports.unknown
                          ? "需核对原确认"
                          : imports.error || imports.readError
                            ? "读取或操作未完成"
                            : imports.busy
                              ? "正在处理"
                              : imports.preview
                                ? "待确认预览"
                                : "已有导入结果"}
                      </ItemDescription>
                    )}
                  </ItemContent>
                </ItemButton>
              )}
              {state.discovery && (
                <ItemButton
                  size="compact"
                  aria-current={view === "discovery" ? "page" : undefined}
                  onClick={() => show("discovery")}
                >
                  <ItemContent>
                    <ItemTitle title="原生资源发现与首次登记">原生资源发现与首次登记</ItemTitle>
                  </ItemContent>
                </ItemButton>
              )}
              {documents && (
                <ItemButton
                  size="compact"
                  aria-current={view === "prompts" ? "page" : undefined}
                  onClick={() => show("prompts")}
                >
                  <ItemContent>
                    <ItemTitle title="管理 Agent 启动提示词">管理 Agent 启动提示词</ItemTitle>
                  </ItemContent>
                </ItemButton>
              )}
            </nav>
          </TabsContent>
          <TabsContent value={kind === "skill" ? "mcp" : "skill"} />
        </ManagementNavigation>
        <ManagementContent ref={content}>
          {view !== "resource" && (
            <BackButton
              label={draft ? "返回资源详情" : "返回资源列表"}
              onBack={() => {
                returning.current = true;
                setView("resource");
              }}
            />
          )}
          {!ready && (
            <ConnectionNotice role="status">
              {deviceLabel ? "此设备当前不可写，仅查看已读取的内容。" : "本机服务尚未就绪，当前仅查看已读取的内容。"}
            </ConnectionNotice>
          )}
          {state.error && <FormError>{state.error}</FormError>}
          {view === "discovery" && state.discovery && (
            <section className="grid min-w-0 grid-cols-1 gap-3 wrap-anywhere">
              <PanelHeader>
                <Subheading>原生资源发现结果</Subheading>
              </PanelHeader>
              <p>
                Skill 持续发现并引用执行用户 ~/.agents/skills 原目录。MCP
                仅首次复制支持的配置，后续由本应用管理；不会启动 MCP，也不会自动为 Agent 启用资源。
              </p>
              {!state.discovery.initialized && <p>此执行设备尚未完成原生资源初始化。</p>}
              <ul>
                {state.discovery.sources.map((item) => (
                  <li key={item.source}>
                    {{ skills: "~/.agents/skills", codex: "Codex MCP", claude: "Claude MCP" }[item.source]}：
                    {
                      {
                        available: "已读取",
                        missing: "来源不存在",
                        unreadable: "来源无法安全读取或解析",
                        limit: "达到本轮发现上限",
                      }[item.state]
                    }
                  </li>
                ))}
              </ul>
              <ul>
                {state.discovery.items.map((item) => (
                  <li key={item.id}>
                    {{ skills: "Skill", codex: "Codex MCP", claude: "Claude MCP" }[item.source]} #{item.ordinal}：
                    {
                      {
                        registered: "已登记（初次结果）",
                        existing: "保留已有登记",
                        unsupported: "包含尚不支持的设置，未导入",
                        invalid: "定义无效，未导入",
                        "missing-variable": "缺少环境变量，未导入",
                        disabled: "原生配置已停用，未导入",
                        ignored: "已忽略此发现来源",
                      }[item.outcome]
                    }
                    {item.source === "skills" && item.outcome === "ignored" && (
                      <Button
                        type="button"
                        variant="outline"

                        disabled={!ready}
                        onClick={() => void client.restoreDiscoveredSkill(item.id)}
                      >
                        恢复发现
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div hidden={kind !== "mcp" || view !== "import"}>
            <McpImportSection
              client={client.imports}
              ready={ready}
              originals={mcpOriginals}
              instanceId={instanceId}
              headingLevel={headingLevel === 1 ? 2 : 3}
            />
          </div>
          {documents && (
            <AgentPromptLibrary
              active={view === "prompts"}
              client={documents}
              agents={agents ?? noAgents}
              ready={ready}
              headingLevel={headingLevel === 1 ? 2 : 3}
            />
          )}
          <div hidden={view !== "resource"}>
            {draft ? (
              <>
                <ResourceEditor
                  key={draft.id}
                  client={client}
                  draft={draft}
                  summary={summary}
                  skillDescription={draft.kind === "skill" ? state.sources.get(draft.id)?.description : undefined}
                  agents={agents ?? noAgents}
                  ready={ready}
                  headingLevel={headingLevel === 1 ? 2 : 3}
                />
                {draft.kind === "mcp" && summary?.kind === "mcp" && (
                  <McpDetails
                    key={summary.id + ":" + summary.revision}
                    client={client}
                    summary={summary}
                    ready={ready && !draft.busy && !draft.unknown}
                    headingLevel={headingLevel === 1 ? 2 : 3}
                  />
                )}
                {draft.kind === "skill" && draft.revision && (
                  <section className="grid min-w-0 grid-cols-1 gap-3 py-3 wrap-anywhere">
                    <PanelHeader>
                      <Subheading>已登记来源的当前正文</Subheading>
                      <FieldDescription>只读浏览；编辑请在原目录完成，下一轮会重新读取。</FieldDescription>
                    </PanelHeader>
                    <SkillSourceActions
                      key={draft.id}
                      path={summary?.kind === "skill" ? summary.sourceRoot : undefined}
                      open={
                        summary?.kind === "skill" && openSkillFolder && ready
                          ? () => openSkillFolder(summary.id)
                          : undefined
                      }
                      readDisabled={!ready || state.loadingSources.has(draft.id)}
                      onRead={() => void client.loadSource(draft.id)}
                    />
                    {state.loadingSources.has(draft.id) ? (
                      <p role="status">正在读取来源…</p>
                    ) : state.sourceErrors.get(draft.id) ? (
                      <FormError>{state.sourceErrors.get(draft.id)}</FormError>
                    ) : state.sources.get(draft.id) ? (
                      (() => {
                        const source = state.sources.get(draft.id)!;
                        return (
                          <>
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant="outline">{source.nativeName}</Badge>
                              <span>
                                {source.files.length} 个文件 · {Math.ceil(source.bytes / 1024)} KiB
                              </span>
                            </div>
                            {summary?.kind !== "skill" || source.sourceRoot !== summary.sourceRoot ? (
                              <FieldDescription>已读取来源：{source.sourceRoot}</FieldDescription>
                            ) : null}
                            {source.canonicalRoot !== source.sourceRoot && (
                              <FieldDescription>当前指向：{source.canonicalRoot}</FieldDescription>
                            )}
                            <DocumentMarkdown text={source.markdown} headingOffset={headingLevel + 1} />
                            <ConfirmationDisclosure>
                              <ConfirmationSummary>支撑文件（{source.files.length}）</ConfirmationSummary>
                              <ul className="grid min-w-0 grid-cols-1 gap-2">
                                {source.files.map((file) => (
                                  <li key={file.path}>
                                    <code>{file.path}</code>
                                    {file.executable && <span>可执行</span>}
                                  </li>
                                ))}
                              </ul>
                            </ConfirmationDisclosure>
                          </>
                        );
                      })()
                    ) : (
                      <FieldDescription>读取来源后显示正文。</FieldDescription>
                    )}
                  </section>
                )}
              </>
            ) : (
              <EmptyState title={<Subheading>{kind === "skill" ? "Skill 资源" : "MCP 资源"}</Subheading>}>
                {registered.length
                  ? matching.length
                    ? "选择左侧登记查看详情，或登记新资源。"
                    : "调整搜索条件或清空搜索，查看已有登记。"
                  : state.catalogRead[kind] === "ready"
                    ? kind === "skill"
                      ? "登记 Skill 原目录，然后在 Agent 设置中选择启用。"
                      : "登记或批量导入 MCP，然后在 Agent 设置中选择启用。"
                    : "读取登记列表后可选择资源。"}
              </EmptyState>
            )}
          </div>
        </ManagementContent>
      </ManagementLayout>
    </section>
  );
  return (
    <Tabs
      value={kind}
      activationMode="manual"
      onValueChange={(next) => chooseKind(next === "mcp" ? "mcp" : "skill")}
      asChild
    >
      {page}
    </Tabs>
  );
}

function SkillSourceActions({
  path,
  open,
  onRead,
  readDisabled,
}: {
  path?: string;
  open?: () => Promise<void>;
  onRead(): void;
  readDisabled: boolean;
}) {
  const [feedback, setFeedback] = useState("");
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={readDisabled} onClick={onRead}>
          读取最新来源
        </Button>
        {path && (
          <Button
            type="button"
            variant="outline"

            onClick={async () => {
              try {
                if (open) await open();
                else await copyMessage(path);
                setFeedback(open ? "已打开文件夹。" : "已复制设备路径。");
              } catch {
                setFeedback(open ? "无法打开来源目录。" : "无法复制，请手动选择目录路径。");
              }
            }}
          >
            {open ? "打开文件夹" : "复制设备路径"}
          </Button>
        )}
      </div>
      {feedback && <FieldDescription role="status">{feedback}</FieldDescription>}
    </>
  );
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedResourcesPage(
  props: Omit<import("react").ComponentProps<typeof ResourcesPage>, "client" | "documents">,
) {
  const { resourceClient, agentDocumentsClient } = useWorkbenchClients();
  return <ResourcesPage {...props} client={resourceClient} documents={agentDocumentsClient} />;
}
