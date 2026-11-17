import { OwnedServerClient } from "./features/local-server/client";
import { LocalServerPage } from "./features/local-server/page";
import { primaryTraceSource } from "./features/traces/sources";
import { AgentSetupClient } from "./features/agent-setup/client";
import { QuickConversationClient } from "./features/quick-conversation/client";
import { QuickConversation } from "./features/quick-conversation/page";
import { ConversationTitlesClient, RenameConversation } from "./features/quick-conversation/titles";
import { PreferencesClient } from "./features/preferences/client";
import { PreferencesPage } from "./features/preferences/page";
import { errorMessage } from "./client";
import { PrimarySourceChooser, PrimarySourceDialog } from "./features/primary-sources";
import { EngineConfigurationsClient } from "./features/engine-configurations/client";
import { useEffect, useState, useRef, useMemo, useSyncExternalStore, type SetStateAction } from "react";
import { browserPanelInsets } from "@cwb/desktop-contracts";
import { BrowserClient } from "./features/browser/client";
import { BrowserPage } from "./features/browser/page";
import type { Conversation } from "@cwb/runtime-core";
import { ProjectClient } from "./features/projects/client";
import { ProjectEditor, ProjectPage } from "./features/projects/page";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { Button } from "./components/ui/button";
import { Badge } from "./components/ui/badge";
import { useWorkbench } from "./use-workbench";
import { CreateAgent } from "./features/create-forms";
import { ConversationView } from "./features/conversation";
import { AgentDocumentsClient } from "./features/agent-documents/client";
import { AgentConfiguration } from "./features/agent-configuration";
import { KnowledgeClient } from "./features/knowledge/client";
import { KnowledgePage } from "./features/knowledge-page";
import { CronClient } from "./features/cron/client";
import { CronPage } from "./features/cron-page";
import { AuthorizationPage } from "./features/authorization-page";
import { EngineConfigurations } from "./features/engine-configurations";
import { engineName } from "./features/engine-label";
import { EngineBinding, type BindingDrafts } from "./features/engine-binding";
import { ResourceClient } from "./features/resources/client";
import { ResourcesPage } from "./features/resources-page";
import { AgentResources } from "./features/agent-resources";
import { DevicesClient } from "./features/devices/client";
import { DevicesPage } from "./features/devices-page";
import { GroupsClient } from "./features/groups-client";
import { GroupsPage } from "./features/groups-page";
import { ActivityPanel } from "./features/requests";
import { WorkspaceSidebar } from "./features/workspace/sidebar";

export function Workbench({
  bridge,
  clientKind = "electron",
}: {
  bridge?: DesktopBridge;
  clientKind?: "electron" | "dashboard";
}) {
  if (!bridge)
    return (
      <main className="desktop-required">
        <h1>工作台</h1>
        <p>请通过桌面应用打开此工作区。</p>
      </main>
    );
  return <ExecutionWorkbench bridge={bridge} clientKind={clientKind} />;
}
function ExecutionWorkbench({ bridge, clientKind }: { bridge: DesktopBridge; clientKind: "electron" | "dashboard" }) {
  const chooser = useMemo(() => new PrimarySourceChooser(bridge), [bridge]);
  return (
    <>
      <ConnectedWorkbench bridge={chooser.bridge} clientKind={clientKind} />
      <PrimarySourceDialog chooser={chooser} />
    </>
  );
}
function ConnectedWorkbench({ bridge, clientKind }: { bridge: DesktopBridge; clientKind: "electron" | "dashboard" }) {
  const agentSetupClient = useMemo(() => new AgentSetupClient(bridge), [bridge]);
  const [returnToAgentSetup, setReturnToAgentSetup] = useState(false);
  const beginAgentSetup = () => {
    agentSetupClient.newDraft();
    setMode("create-agent");
  };
  const quickClient = useMemo(() => new QuickConversationClient(bridge), [bridge]);
  const quickState = useSyncExternalStore(quickClient.subscribe, quickClient.getState);
  const titlesClient = useMemo(() => new ConversationTitlesClient(bridge), [bridge]);
  const titlesInstance = useRef<string | undefined>(undefined);
  const [quickDraftKey, setQuickDraftKey] = useState<string>();
  const preferencesClient = useMemo(() => new PreferencesClient(bridge), [bridge]);
  const preferencesState = useSyncExternalStore(preferencesClient.subscribe, preferencesClient.getState);
  const projectClient = useMemo(() => new ProjectClient(bridge), [bridge]);
  const projectState = useSyncExternalStore(projectClient.subscribe, projectClient.getState);
  useEffect(() => projectClient.start(), [projectClient]);
  const [selectedProject, setSelectedProject] = useState<string>();
  const [workspaceOpen, setWorkspaceOpen] = useState(true);
  const [projectDraftKey, setProjectDraftKey] = useState<string>();
  const [showArchived, setShowArchived] = useState(false);

  const groupsClient = useMemo(() => new GroupsClient(bridge), [bridge]);
  const [selectedGroup, setSelectedGroup] = useState<string>();
  const [deviceRequest, setDeviceRequest] = useState<{
    hostId: string;
    conversationId?: string;
    groupName?: string;
    groupId?: string;
    nonce: number;
  }>();
  const ownedServerClient = useMemo(() => new OwnedServerClient(bridge), [bridge]);
  const devicesClient = useMemo(() => new DevicesClient(bridge), [bridge]);
  const engineConfigurationsClient = useMemo(() => new EngineConfigurationsClient(bridge), [bridge]);
  const resourceClient = useMemo(() => new ResourceClient(bridge), [bridge]);
  useEffect(() => resourceClient.start(), [resourceClient]);
  const cronClient = useMemo(() => new CronClient(bridge), [bridge]);
  const knowledgeClient = useMemo(() => new KnowledgeClient(bridge), [bridge]);
  const bindingDrafts = useRef<BindingDrafts>(new Map());
  const [configurationEpoch, setConfigurationEpoch] = useState(0);
  const [agentBinding, setAgentBinding] = useState<{ agentId: string; configurationId: string | null }>();
  const agentDocumentsClient = useMemo(() => new AgentDocumentsClient(bridge), [bridge]);
  const { desktop, snapshot, error, refresh } = useWorkbench(bridge);
  const traceSource = useMemo(
    () => (desktop.instanceId ? primaryTraceSource(bridge, desktop.instanceId) : undefined),
    [bridge, desktop.instanceId],
  );
  const [selectedAgent, setSelectedAgent] = useState<string>();
  const [selectedConversation, setSelectedConversation] = useState<string>();
  const browserClient = useMemo(() => new BrowserClient(bridge), [bridge]);
  const [browserAgent, setBrowserAgent] = useState<string>();
  const [navigationError, setNavigationError] = useState<string>();
  const [quitting, setQuitting] = useState(false);
  const navigationEpoch = useRef(0);
  const [mode, setModeState] = useState<
    | "preferences"
    | "browser"
    | "project"
    | "project-editor"
    | "project-conversation"
    | "local-server"
    | "devices"
    | "groups"
    | "welcome"
    | "create-agent"
    | "create-conversation"
    | "conversation"
    | "agent-configuration"
    | "authorizations"
    | "resources"
    | "knowledge"
    | "cron"
    | "engine-configurations"
  >("welcome");
  const setMode = (next: SetStateAction<typeof mode>) => {
    const target = typeof next === "function" ? next(mode) : next;
    if (target === mode) return;
    const epoch = ++navigationEpoch.current;
    if (!browserClient.hasPanel) {
      setModeState(target);
      setNavigationError(undefined);
      return;
    }
    void browserClient
      .leave()
      .then(() => {
        if (epoch === navigationEpoch.current) {
          setModeState(target);
          setNavigationError(undefined);
        }
      })
      .catch(() => {
        if (epoch === navigationEpoch.current)
          setNavigationError("原网页尚未确认隐藏，暂时保留此页。请再次选择目标页面以重试。");
      });
  };
  useEffect(() => {
    if (
      !selectedAgent &&
      (preferencesState.value || preferencesState.error || preferencesState.readError) &&
      snapshot?.agents[0]
    ) {
      const preferred = snapshot.agents.find(
        (agent) =>
          agent.id === preferencesState.value?.defaultAgentId &&
          snapshot.engines.some((engine) => engine.id === agent.engine && engine.available),
      );
      setSelectedAgent(preferred?.id ?? snapshot.agents[0].id);
    }
  }, [selectedAgent, snapshot?.agents, preferencesState.value, preferencesState.error, preferencesState.readError]);
  const [dark, setDark] = useState(() => localStorage.getItem("cwb-workbench-theme") === "dark");
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("cwb-workbench-theme", dark ? "dark" : "light");
  }, [dark]);
  const agent = snapshot?.agents.find((value) => value.id === selectedAgent);
  const agentEngine = snapshot?.engines.find((value) => value.id === agent?.engine);
  const conversation = snapshot?.conversations.find((value) => !value.purpose && value.id === selectedConversation);
  const project = projectState.projects.find((value) => value.id === selectedProject);
  const conversations =
    snapshot?.conversations.filter(
      (value) =>
        !value.purpose && value.projectId === selectedProject && (selectedProject || value.agentId === selectedAgent),
    ) ?? [];
  const openConversation = (value: Conversation) => {
    setSelectedProject(value.projectId);
    setSelectedAgent(value.agentId);
    setSelectedConversation(value.id);
    setMode("conversation");
  };
  const beginConversation = (forProject = false) => {
    const defaults = preferencesClient.getState().value;
    if (!defaults) {
      setNavigationError("请先读取工作台默认设置，再开始新会话。");
      setMode("preferences");
      return;
    }
    const currentProject = forProject ? project : undefined;
    const key = currentProject
      ? `project:${currentProject.id}`
      : `private:${selectedAgent ?? defaults.defaultAgentId ?? ""}`;
    setQuickDraftKey(
      quickClient.begin(
        key,
        selectedAgent ?? defaults.defaultAgentId ?? snapshot?.agents[0]?.id ?? "",
        defaults,
        currentProject,
      ),
    );
    setMode(currentProject ? "project-conversation" : "create-conversation");
  };
  const beginProjectConversation = () => beginConversation(true);
  const executions = snapshot?.executions.filter((value) => value.conversationId === selectedConversation) ?? [];
  const requests = snapshot?.pending.filter((value) => value.conversationId === selectedConversation) ?? [];
  const ready = desktop.status === "ready" && !!snapshot?.healthy && !snapshot.closing;
  useEffect(() => preferencesClient.connect(desktop), [preferencesClient, desktop]);
  useEffect(() => {
    quickClient.connect(desktop);
    agentSetupClient.connect(desktop);
    if (desktop.instanceId && titlesInstance.current !== desktop.instanceId) {
      titlesInstance.current = desktop.instanceId;
      titlesClient.reset();
    }
  }, [quickClient, titlesClient, agentSetupClient, desktop]);
  useEffect(() => {
    if (ready) void projectClient.refresh();
  }, [projectClient, ready]);
  useEffect(() => {
    let active = true;
    setAgentBinding(undefined);
    if (ready && selectedAgent)
      void bridge.agentEngineConfiguration(selectedAgent).then(
        (value) => {
          if (active) setAgentBinding(value);
        },
        () => {},
      );
    return () => {
      active = false;
    };
  }, [bridge, ready, selectedAgent, configurationEpoch]);
  const configurationChanged = () => setConfigurationEpoch((value) => value + 1);
  const status =
    desktop.status === "starting"
      ? "正在连接"
      : desktop.status === "stopped"
        ? "本机服务已停止"
        : desktop.status === "stopping"
          ? "正在停止"
          : desktop.status === "failed"
            ? "连接已断开"
            : snapshot?.healthy === false
              ? "服务需要检查"
              : desktop.ownership === "attached"
                ? "独立 Server 已连接"
                : "本机服务已连接";
  return (
    <div
      className={`workbench ${mode === "browser" ? "browser-workbench" : ""}`}
      style={{ "--workspace-nav-width": `${browserPanelInsets.left}px` } as React.CSSProperties}
    >
      <aside className="workspace-nav" aria-label="工作区导航">
        <header className="brand">
          <div className="brand-mark" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 26 26" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="4" y="4" width="7" height="7" rx="1.5" />
              <rect x="15" y="4" width="7" height="7" rx="1.5" />
              <rect x="4" y="15" width="7" height="7" rx="1.5" />
              <path d="M15 15h7v7h-7z" />
            </svg>
          </div>
          <div>
            <strong>工作台</strong>
            <span>{desktop.ownership === "attached" ? "独立 Server 工作区" : "本机工作区"}</span>
          </div>
        </header>
        <Button
          type="button"
          variant={mode === "browser" ? "secondary" : "ghost"}
          disabled={!ready}
          onClick={() => {
            if (mode !== "browser") {
              setBrowserAgent(selectedAgent);
              setMode("browser");
            }
          }}
        >
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18" />
          </svg>
          浏览器
        </Button>
        <Button
          type="button"
          variant={mode === "authorizations" ? "secondary" : "ghost"}
          onClick={() => setMode("authorizations")}
        >
          授权管理{snapshot?.pending.length ? ` (${snapshot.pending.length})` : ""}
        </Button>
        <Button type="button" variant={mode === "cron" ? "secondary" : "ghost"} onClick={() => setMode("cron")}>
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          >
            <circle cx="12" cy="12" r="8" />
            <path d="M12 7v5l3 2" />
          </svg>
          计划任务
        </Button>
        <Button
          type="button"
          variant={mode === "knowledge" ? "secondary" : "ghost"}
          onClick={() => setMode("knowledge")}
        >
          知识库
        </Button>
        <Button
          type="button"
          variant={mode === "engine-configurations" ? "secondary" : "ghost"}
          onClick={() => setMode("engine-configurations")}
        >
          引擎配置
        </Button>
        <Button
          type="button"
          variant={mode === "resources" ? "secondary" : "ghost"}
          onClick={() => setMode("resources")}
        >
          资源库
        </Button>
        <Button type="button" variant={mode === "groups" ? "secondary" : "ghost"} onClick={() => setMode("groups")}>
          群聊
        </Button>
        {clientKind === "electron" && (
          <Button
            type="button"
            variant={mode === "local-server" ? "secondary" : "ghost"}
            onClick={() => setMode("local-server")}
          >
            本机 Server 管理
          </Button>
        )}
        <Button type="button" variant={mode === "devices" ? "secondary" : "ghost"} onClick={() => setMode("devices")}>
          设备
        </Button>
        <Button
          type="button"
          variant={mode === "preferences" ? "secondary" : "ghost"}
          onClick={() => setMode("preferences")}
        >
          默认设置
        </Button>
        <nav className="navigation-section project-navigation" aria-label="项目">
          <div className="navigation-heading">
            <h2>项目</h2>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!ready}
              onClick={() => {
                setProjectDraftKey(projectClient.createDraft());
                setSelectedProject(undefined);
                setMode("project-editor");
              }}
            >
              新建项目
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!ready || projectState.loading}
              onClick={() => void projectClient.refresh()}
            >
              刷新项目
            </Button>
          </div>
          <button
            type="button"
            className={`project-nav-item ${!selectedProject ? "selected" : ""}`}
            aria-current={!selectedProject ? "page" : undefined}
            onClick={() => {
              setSelectedProject(undefined);
              setSelectedConversation(undefined);
              setMode("welcome");
            }}
          >
            无项目会话
          </button>
          <div className="project-nav-list">
            {[
              ...new Set(
                projectState.projects
                  .filter((value) => showArchived || !value.archived)
                  .map((value) => value.group ?? "未分组"),
              ),
            ].map((group) => (
              <details key={group} open>
                <summary>{group}</summary>
                <ul>
                  {projectState.projects
                    .filter((value) => (showArchived || !value.archived) && (value.group ?? "未分组") === group)
                    .map((value) => (
                      <li key={value.id}>
                        <button
                          type="button"
                          className={`project-nav-item ${selectedProject === value.id ? "selected" : ""}`}
                          aria-current={selectedProject === value.id ? "page" : undefined}
                          onClick={() => {
                            setSelectedProject(value.id);
                            setSelectedConversation(undefined);
                            setMode("project");
                          }}
                        >
                          {value.name}
                          {value.archived && <small>已归档</small>}
                        </button>
                      </li>
                    ))}
                </ul>
              </details>
            ))}
          </div>
          <label className="project-archive-filter">
            <input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />{" "}
            显示归档项目
          </label>
          {projectState.error && (
            <p role="alert" className="form-error">
              {projectState.error}
            </p>
          )}
        </nav>
        <div className="navigation-section">
          <div className="navigation-heading">
            <h2>Agent</h2>
            <Button variant="ghost" size="sm" type="button" disabled={!ready} onClick={beginAgentSetup}>
              新建
            </Button>
          </div>
          {snapshot?.agents.length ? (
            <div className="agent-list">
              {snapshot.agents.map((value) => (
                <button
                  type="button"
                  className={`agent-nav-item ${selectedAgent === value.id ? "selected" : ""}`}
                  key={value.id}
                  onClick={() => {
                    setSelectedAgent(value.id);
                    setSelectedConversation(undefined);
                    setMode((current) =>
                      current === "groups" ||
                      current === "devices" ||
                      current === "resources" ||
                      current === "authorizations" ||
                      current === "knowledge" ||
                      current === "cron" ||
                      current === "engine-configurations" ||
                      current === "preferences"
                        ? current
                        : selectedProject
                          ? "project"
                          : "welcome",
                    );
                  }}
                >
                  <span className="agent-avatar" aria-hidden="true">
                    {(value.name ?? "A").slice(0, 1)}
                  </span>
                  <span>
                    <strong>{value.name ?? value.id}</strong>
                    <small>{engineName(value.engine)}</small>
                  </span>
                  {selectedAgent === value.id && <span className="selected-marker" aria-hidden="true" />}
                </button>
              ))}
            </div>
          ) : (
            <p className="nav-empty">还没有 Agent</p>
          )}
        </div>
        {agent && (
          <Button type="button" variant="ghost" disabled={!ready} onClick={() => setMode("agent-configuration")}>
            Agent 配置
          </Button>
        )}
        <div className="navigation-section conversation-navigation">
          <div className="navigation-heading">
            <h2>会话</h2>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!ready || !agent}
              onClick={() => beginConversation(!!project)}
            >
              新建
            </Button>
          </div>
          {conversations.length ? (
            conversations.map((value) => (
              <button
                type="button"
                className={`conversation-nav-item ${selectedConversation === value.id && mode === "conversation" ? "selected" : ""}`}
                key={value.id}
                onClick={() => {
                  openConversation(value);
                }}
              >
                <svg
                  aria-hidden="true"
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.3"
                >
                  <path d="M4 3h8a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H6l-4 2V5a2 2 0 0 1 2-2Z" />
                </svg>
                <span>
                  {value.title ?? "会话"}
                  {selectedProject && (
                    <small className="project-conversation-agent">
                      {snapshot?.agents.find((item) => item.id === value.agentId)?.name ?? value.agentId}
                    </small>
                  )}
                </span>
                {snapshot?.pending.some((request) => request.conversationId === value.id) && (
                  <span className="request-indicator" aria-label="有待处理请求" />
                )}
              </button>
            ))
          ) : (
            <p className="nav-empty">{agent ? "创建会话，开始工作" : "先选择一个 Agent"}</p>
          )}
        </div>
        <footer className="nav-footer">
          <p role="status">
            <span className={`connection-dot ${ready ? "connected" : ""}`} />
            {status}
          </p>
          <div>
            <Button type="button" size="sm" variant="ghost" onClick={() => setDark(!dark)}>
              {dark ? "浅色外观" : "深色外观"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={quitting}
              onClick={() => {
                setQuitting(true);
                void bridge
                  .requestQuit()
                  .catch((failure) => setNavigationError(errorMessage(failure, "退出未确认，请重试。")))
                  .finally(() => setQuitting(false));
              }}
            >
              {clientKind === "dashboard" ? "退出登录" : "退出"}
            </Button>
          </div>
        </footer>
      </aside>
      <main className="workspace-body">
        {navigationError && (
          <div className="connection-banner" role="alert">
            {navigationError}
          </div>
        )}
        {(desktop.message || error || snapshot?.healthy === false) && (
          <div role="alert" className="connection-banner">
            {desktop.message ?? error ?? "本机服务需要检查，暂时不能开始新的执行。请重新启动后核对状态。"}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                void refresh();
              }}
            >
              检查连接
            </Button>
          </div>
        )}
        {ready && preferencesState.value && !preferencesState.value.onboardingHandled && (
          <aside className="connection-banner" aria-label="首次配置提示">
            <p>首次使用？可以从当前 Server 的 Codex 或 Claude 原生配置导入。导入需要预览并明确确认，不会持续同步。</p>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                engineConfigurationsClient.patch("tab", "import");
                setMode("engine-configurations");
              }}
            >
              去预览导入
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={preferencesState.busy || preferencesState.unknown}
              onClick={() => void preferencesClient.save({ onboardingHandled: true }, true)}
            >
              不再提醒
            </Button>
            {preferencesState.error && <p role="alert">{preferencesState.error} 请到默认设置只读核对。</p>}
          </aside>
        )}
        {mode === "preferences" && (
          <PreferencesPage
            client={preferencesClient}
            snapshot={snapshot}
            ready={ready}
            onConfigure={() => setMode("engine-configurations")}
          />
        )}
        {clientKind === "electron" && mode === "local-server" && (
          <LocalServerPage client={ownedServerClient} desktop={desktop} active />
        )}
        <DevicesPage
          client={devicesClient}
          requested={deviceRequest}
          active={mode === "devices"}
          desktop={desktop}
          onLocal={() => setMode("welcome")}
        />
        <GroupsPage
          client={groupsClient}
          bridge={bridge}
          devices={devicesClient}
          snapshot={snapshot}
          active={mode === "groups"}
          ready={ready}
          selected={selectedGroup}
          onSelect={setSelectedGroup}
          onDevices={(hostId, conversationId, groupName, groupId) => {
            if (hostId) setDeviceRequest({ hostId, conversationId, groupName, groupId, nonce: Date.now() });
            setMode("devices");
          }}
          onAuthorizations={() => setMode("authorizations")}
          onBrowser={(agentId) => {
            setBrowserAgent(agentId);
            setMode("browser");
          }}
        />
        {mode === "engine-configurations" && returnToAgentSetup && (
          <div className="project-context-bar">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setReturnToAgentSetup(false);
                setMode("create-agent");
              }}
            >
              返回新建 Agent
            </Button>
            <span>创建草稿已保留，导入后可直接选择此配置。</span>
          </div>
        )}
        <EngineConfigurations
          client={engineConfigurationsClient}
          active={mode === "engine-configurations"}
          ready={ready}
          onChanged={configurationChanged}
          nativeDefaults={preferencesState.nativeDefaults}
          authorizeSource={(input) => bridge.selectPrimarySource(input)}
        />
        <CronPage
          client={cronClient}
          snapshot={snapshot}
          active={mode === "cron"}
          ready={ready}
          onConversation={(id) => {
            const value = snapshot?.conversations.find(
              (conversation) => !conversation.purpose && conversation.id === id,
            );
            if (value) {
              openConversation(value);
            }
          }}
        />
        {mode === "preferences" ||
        mode === "groups" ||
        mode === "local-server" ||
        mode === "devices" ||
        mode === "cron" ||
        mode === "engine-configurations" ? null : mode === "browser" ? (
          <BrowserPage
            nativeControl={desktop?.browserControl === "native"}
            client={browserClient}
            snapshot={snapshot}
            requestedAgent={browserAgent}
            ready={ready}
            onAuthorizations={() => setMode("authorizations")}
            onSource={(id) => {
              const value = snapshot?.conversations.find((item) => item.id === id);
              if (value?.purpose?.kind === "group-member") {
                setSelectedGroup(value.purpose.groupId);
                setMode("groups");
              } else if (value && !value.purpose) {
                openConversation(value);
              } else setNavigationError("原任务暂时无法打开，请核对本机状态。");
            }}
          />
        ) : mode === "project-editor" && projectDraftKey ? (
          <ProjectEditor
            client={projectClient}
            draftKey={projectDraftKey}
            bridge={bridge}
            ready={ready}
            onCancel={() => setMode(selectedProject ? "project" : "welcome")}
            onSaved={(value) => {
              setSelectedProject(value.id);
              setMode("project");
              void refresh();
            }}
          />
        ) : mode === "project-conversation" && project && quickDraftKey ? (
          <QuickConversation
            client={quickClient}
            draftKey={quickDraftKey}
            snapshot={snapshot}
            ready={ready}
            onCancel={() => setMode("project")}
            onCreated={(value) => {
              openConversation(value);
              void refresh();
            }}
            onConfigure={(id) => {
              setSelectedAgent(id);
              setMode("agent-configuration");
            }}
            onReloadDefaults={async () => {
              await preferencesClient.refresh();
              return preferencesClient.getState().value;
            }}
          />
        ) : mode === "project" && project ? (
          <ProjectPage
            key={project.id}
            client={projectClient}
            project={project}
            conversations={
              snapshot?.conversations.filter((value) => !value.purpose && value.projectId === project.id) ?? []
            }
            agents={snapshot?.agents ?? []}
            ready={ready}
            onEdit={() => {
              setProjectDraftKey(projectClient.editDraft(project));
              setMode("project-editor");
            }}
            onNewConversation={beginProjectConversation}
            onConversation={openConversation}
          />
        ) : mode === "knowledge" ? (
          <KnowledgePage client={knowledgeClient} ready={ready} onServiceCheck={() => void refresh()} />
        ) : mode === "resources" ? (
          <ResourcesPage
            client={resourceClient}
            ready={ready}
            agents={snapshot?.agents ?? []}
            documents={agentDocumentsClient}
          />
        ) : mode === "authorizations" && snapshot ? (
          <AuthorizationPage
            bridge={bridge}
            snapshot={snapshot}
            ready={ready}
            onRefresh={() => void refresh()}
            onOpenConversation={(conversationId) => {
              const value = snapshot.conversations.find((item) => item.id === conversationId);
              if (value?.purpose) {
                if (value.purpose.kind === "group-member") {
                  setSelectedGroup(value.purpose.groupId);
                  setMode("groups");
                }
                return;
              }
              if (value) {
                openConversation(value);
              }
            }}
          />
        ) : mode === "agent-configuration" && agent ? (
          <AgentConfiguration
            key={agent.id}
            client={agentDocumentsClient}
            agent={agent}
            ready={ready}
            connection={
              <>
                <EngineBinding
                  bridge={bridge}
                  agentId={agent.id}
                  engine={agent.engine}
                  ready={ready}
                  drafts={bindingDrafts.current}
                  onManage={() => setMode("engine-configurations")}
                  onBound={configurationChanged}
                />
                <AgentResources
                  client={resourceClient}
                  agentId={agent.id}
                  ready={ready}
                  onManage={() => setMode("resources")}
                />
              </>
            }
          />
        ) : mode === "create-agent" ? (
          <CreateAgent
            bridge={bridge}
            client={agentSetupClient}
            engines={snapshot?.engines ?? []}
            onCancel={() => setMode("welcome")}
            onConfigure={() => {
              setReturnToAgentSetup(true);
              engineConfigurationsClient.patch("tab", "import");
              setMode("engine-configurations");
            }}
            onCreated={(value, receipt) => {
              setReturnToAgentSetup(false);
              setSelectedAgent(value.id);
              setSelectedConversation(undefined);
              void (async () => {
                await Promise.all([refresh(), preferencesClient.refresh()]);
                const defaults = preferencesClient.getState().value;
                if (receipt.configurationId && defaults) {
                  setQuickDraftKey(quickClient.begin(`private:${value.id}`, value.id, defaults));
                  setMode("create-conversation");
                } else setMode("agent-configuration");
              })().catch((failure) => {
                setNavigationError(errorMessage(failure, "Agent 已创建，读取后续状态失败，请核对。"));
                setMode("agent-configuration");
              });
            }}
          />
        ) : mode === "create-conversation" && quickDraftKey ? (
          <QuickConversation
            client={quickClient}
            draftKey={quickDraftKey}
            snapshot={snapshot}
            ready={ready}
            onCancel={() => setMode("welcome")}
            onCreated={(value) => {
              openConversation(value);
              void refresh();
            }}
            onConfigure={(id) => {
              setSelectedAgent(id);
              setMode("agent-configuration");
            }}
            onReloadDefaults={async () => {
              await preferencesClient.refresh();
              return preferencesClient.getState().value;
            }}
          />
        ) : mode === "conversation" && conversation && agent ? (
          <>
            {!agentEngine?.available && (
              <div className="connection-banner" role="status">
                {engineName(agent.engine)} 当前未安装或不可用。配置和文档仍可编辑，发送与原生操作暂不可用。
              </div>
            )}
            {!agentBinding?.configurationId && (
              <div className="connection-banner" role="status">
                {agentBinding ? "此 Agent 还未选择连接配置，暂时不能发送消息。" : "正在核对 Agent 的连接配置。"}
                <Button type="button" size="sm" variant="outline" onClick={() => setMode("agent-configuration")}>
                  配置 Agent
                </Button>
              </div>
            )}
            {project && (
              <div className="project-context-bar">
                <span>
                  {project.name}
                  {project.archived ? " · 已归档" : ""}
                </span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setMode("project")}>
                  项目概览
                </Button>
              </div>
            )}
            <div className={`conversation-layout has-file-workspace ${workspaceOpen ? "" : "workspace-collapsed"}`}>
              <ConversationView
                key={conversation.id}
                traceSource={traceSource}
                traceReady={ready}
                pending={requests}
                draft={{
                  text: quickState.messages.get(conversation.id) ?? "",
                  set: (value) => {
                    const previous = quickClient.getState().messages.get(conversation.id) ?? "";
                    quickClient.setMessage(conversation.id, typeof value === "function" ? value(previous) : value);
                  },
                }}
                workspaceControl={
                  <>
                    <RenameConversation client={titlesClient} conversation={conversation} ready={ready} />
                    <Button
                      type="button"
                      variant="outline"
                      id="local-workspace-control"
                      aria-expanded={workspaceOpen}
                      aria-controls={workspaceOpen ? "local-file-workspace" : undefined}
                      onClick={() => setWorkspaceOpen((value) => !value)}
                    >
                      工作区
                      {requests.some((request) => request.state === "pending")
                        ? ` · 待处理 ${requests.filter((request) => request.state === "pending").length}`
                        : ""}
                    </Button>
                  </>
                }
                bridge={bridge}
                agent={agent}
                conversation={conversation}
                executions={executions}
                canSend={
                  ready &&
                  !!agentEngine?.available &&
                  agentBinding?.agentId === agent.id &&
                  !!agentBinding.configurationId
                }
                canChangeDirectory={
                  ready && !!agentEngine?.available && !!agentEngine.capabilities.changeDirectoryInSession
                }
                canSteer={!!agentEngine?.nativeSteering}
                canReconcile={!!agentEngine?.readOnlyReconciliation}
                steering={snapshot?.steering.filter((item) => item.conversationId === conversation.id) ?? []}
                agentBlocked={
                  snapshot?.executions.some((value) => value.agentId === agent.id && value.status === "unknown") ??
                  false
                }
              />
              {workspaceOpen && (
                <WorkspaceSidebar
                  bridge={bridge}
                  target={{ conversationId: conversation.id }}
                  cwd={conversation.cwd}
                  sequence={snapshot?.sequence ?? 0}
                  ready={ready}
                  pendingCount={requests.filter((request) => request.state === "pending").length}
                  id="local-file-workspace"
                  controlId="local-workspace-control"
                  onClose={() => setWorkspaceOpen(false)}
                  activity={
                    <ActivityPanel
                      bridge={bridge}
                      conversations={snapshot?.conversations}
                      canReconcile={!!agentEngine?.readOnlyReconciliation}
                      executions={snapshot?.executions.filter((value) => value.agentId === agent.id) ?? []}
                      requests={requests}
                    />
                  }
                />
              )}
            </div>
          </>
        ) : (
          <section className="welcome">
            <div className="welcome-top">
              <Badge variant="outline">{desktop.ownership === "attached" ? "主 Server" : "本机"}</Badge>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  void refresh();
                }}
                disabled={desktop.status === "starting"}
              >
                刷新
              </Button>
            </div>
            <div className="welcome-content">
              <svg
                className="welcome-symbol"
                aria-hidden="true"
                viewBox="0 0 40 40"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <path d="M20 5v30M5 20h30M9.5 9.5l21 21M9.5 30.5l21-21" />
                <circle cx="20" cy="20" r="5" fill="var(--background)" />
              </svg>
              <h1>{agent ? (agent.name ?? "Agent") : "开始你的工作"}</h1>
              <p>
                {agent ? "选择已有会话，或为新的工作开启一段会话。" : "创建一个 Agent，在自己的工作目录中开始会话。"}
              </p>
              <Button type="button" disabled={!ready} onClick={() => (agent ? beginConversation() : beginAgentSetup())}>
                {agent ? "新建会话" : "创建第一个 Agent"}
              </Button>
            </div>
            <div className="welcome-footer">
              <span>{desktop.ownership === "attached" ? "工作记录保存在主 Server" : "工作记录保存在本机"}</span>
              <span>{snapshot?.agents.length ?? 0} 个 Agent</span>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
