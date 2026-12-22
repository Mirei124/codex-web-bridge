import { ConnectionNotice, FormError, ListStatus, EmptyState } from "../components/ui/status";
import { colorClasses } from "../components/ui/color-classes";
import { ManagementContent, ManagementLayout, ManagementNavigation } from "../components/ui/management";
import { PanelHeader } from "../components/ui/panel";
import { IconButton } from "../components/ui/icon-button";
import { RefreshCw } from "lucide-react";
import "./resources/catalog.css";
import { useWorkbenchClients } from "../clients-context";
import { useEffect, useState, useSyncExternalStore } from "react";
import { MarkdownContent } from "../components/markdown-content";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Badge } from "../components/ui/badge";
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
  return (
    <section className="resources-page @container/management">
      <ManagementLayout className="resources-layout">
        <ManagementNavigation className="resource-catalog" aria-label="登记资源">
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
          <nav aria-label="资源类型" className="resource-kind-nav segmented-control">
            <Button
              type="button"
              variant={kind === "skill" ? "secondary" : "ghost"}
              aria-current={kind === "skill" ? "page" : undefined}
              aria-pressed={kind === "skill"}
              onClick={() => setKind("skill")}
            >
              Skills
            </Button>
            <Button
              type="button"
              variant={kind === "mcp" ? "secondary" : "ghost"}
              aria-current={kind === "mcp" ? "page" : undefined}
              aria-pressed={kind === "mcp"}
              onClick={() => setKind("mcp")}
            >
              MCP
            </Button>
          </nav>
          <section>
            <PanelHeader
              actions={
                <Button type="button" size="sm" variant="outline" disabled={!ready} onClick={() => client.create(kind)}>
                  {kind === "skill" ? "登记 Skill" : "登记 MCP"}
                </Button>
              }
            >
              <Subheading>{kind === "skill" ? "已登记的 Skill" : "已登记的 MCP"}</Subheading>
            </PanelHeader>
            <Input
              type="search"
              aria-label="筛选登记资源"
              placeholder="查找名称或简介"
              value={queries[kind]}
              onChange={(event) => setQueries({ ...queries, [kind]: event.target.value })}
            />
            <ul>
              {matching.map((item) => (
                <li key={item.id}>
                  <Button
                    type="button"
                    variant={state.selected === item.id ? "secondary" : "ghost"}
                    aria-current={state.selected === item.id ? "true" : undefined}
                    onClick={() => client.open(item)}
                  >
                    <span>{item.name}</span>
                    <small
                      className={state.selected === item.id ? colorClasses.secondaryCaption : colorClasses.mutedCaption}
                    >
                      {item.kind === "skill" ? "目录引用" : item.transport === "stdio" ? "stdio" : "HTTP"}
                    </small>
                  </Button>
                  {item.kind === "mcp" && item.description && <p className="muted">{item.description}</p>}
                </li>
              ))}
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
          </section>
          {[...state.drafts.values()].some((item) => item.kind === kind && !item.revision) && (
            <section>
              <Subheading>未完成草稿</Subheading>
              <ul>
                {[...state.drafts.values()]
                  .filter((item) => item.kind === kind && !item.revision)
                  .map((item) => (
                    <li key={item.id}>
                      <Button
                        type="button"
                        variant={state.selected === item.id ? "secondary" : "ghost"}
                        onClick={() => client.selectDraft(item.id)}
                      >
                        {item.name ||
                          `未命名 ${item.kind === "skill" ? "Skill" : `MCP · ${item.transport === "stdio" ? "stdio" : "HTTP"}`}`}
                        {item.unknown ? " · 需核对" : ""}
                      </Button>
                    </li>
                  ))}
              </ul>
            </section>
          )}
        </ManagementNavigation>
        <ManagementContent className="resource-detail">
          {!ready && (
            <ConnectionNotice role="status">
              {deviceLabel ? "此设备当前不可写，仅查看已读取的内容。" : "本机服务尚未就绪，当前仅查看已读取的内容。"}
            </ConnectionNotice>
          )}
          {state.error && <FormError>{state.error}</FormError>}
          {state.discovery && (
            <details className="resource-discovery">
              <summary>原生资源发现与首次登记</summary>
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
            </details>
          )}
          <div hidden={kind !== "mcp"}>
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
              client={documents}
              agents={agents ?? noAgents}
              ready={ready}
              headingLevel={headingLevel === 1 ? 2 : 3}
            />
          )}
          {draft ? (
            <>
              <ResourceEditor
                key={draft.id}
                client={client}
                draft={draft}
                summary={summary}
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
                <section className="resource-source">
                  <PanelHeader
                    actions={
                      <Button
                        type="button"
                        variant="outline"

                        disabled={!ready || state.loadingSources.has(draft.id)}
                        onClick={() => void client.loadSource(draft.id)}
                      >
                        读取最新来源
                      </Button>
                    }
                  >
                    <Subheading>已登记来源的当前正文</Subheading>
                    <p className="muted">只读浏览；编辑请在原目录完成，下一轮会重新读取。</p>
                  </PanelHeader>
                  {summary?.kind === "skill" && (
                    <SkillFolderAction
                      key={summary.id}
                      path={summary.sourceRoot}
                      open={openSkillFolder && ready ? () => openSkillFolder(summary.id) : undefined}
                    />
                  )}
                  {state.loadingSources.has(draft.id) ? (
                    <p role="status">正在读取来源…</p>
                  ) : state.sourceErrors.get(draft.id) ? (
                    <FormError>{state.sourceErrors.get(draft.id)}</FormError>
                  ) : state.sources.get(draft.id) ? (
                    (() => {
                      const source = state.sources.get(draft.id)!;
                      return (
                        <>
                          <div className="resource-source-meta">
                            <Badge variant="outline">{source.nativeName}</Badge>
                            <span>
                              {source.files.length} 个文件 · {Math.ceil(source.bytes / 1024)} KiB
                            </span>
                          </div>
                          <p>{source.description}</p>
                          <p className="source-path">{source.sourceRoot}</p>
                          {source.canonicalRoot !== source.sourceRoot && (
                            <p className="muted source-path">当前指向：{source.canonicalRoot}</p>
                          )}
                          <div className={`knowledge-preview resource-preview ${colorClasses.inlineCode}`}>
                            <MarkdownContent text={source.markdown} headingOffset={headingLevel + 1} links={false} />
                          </div>
                          <details>
                            <summary>支撑文件（{source.files.length}）</summary>
                            <ul className="resource-files">
                              {source.files.map((file) => (
                                <li key={file.path}>
                                  <code>{file.path}</code>
                                  {file.executable && <span>可执行</span>}
                                </li>
                              ))}
                            </ul>
                          </details>
                        </>
                      );
                    })()
                  ) : (
                    <p className="muted">读取来源后显示正文。</p>
                  )}
                </section>
              )}
            </>
          ) : (
            <EmptyState title={<Subheading>登记可复用的能力</Subheading>}>
              Skill 引用执行设备的原目录；MCP 登记运行配置。登记后，到 Agent 配置中选择启用。
              <br />
              资源不会自动加入所有 Agent，也不会创建项目或会话级覆盖。
            </EmptyState>
          )}
        </ManagementContent>
      </ManagementLayout>
    </section>
  );
}

function SkillFolderAction({ path, open }: { path: string; open?: () => Promise<void> }) {
  const [feedback, setFeedback] = useState("");
  return (
    <>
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
      {feedback && <p role="status">{feedback}</p>}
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
