import { Actions, TabNode, TabSetNode } from "flexlayout-react";
import { createPilotDock, openPilotTab, PilotDock, OpenInTab, type PilotTab } from "./dock";
import { useEffect, useRef, useState } from "react";
import {
  Activity,
  Globe2,
  Monitor,
  Settings,
  Ellipsis,
  BookOpen,
  CalendarClock,
  Users,
  Cpu,
  Library as LibraryIcon,
  Compass,
  ArrowUpRight,
  Bot,
  ChevronRight,
  FileDiff,
  Folder,
  Menu,
  MessageSquare,
  Moon,
  Plus,
  Search,
  Sparkles,
  Sun,
} from "lucide-react";
import { Button } from "@/workbench/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/workbench/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/workbench/components/ui/dialog";
import { Agent, agentSections, initialAgent, type AgentProfile, type AgentSection } from "./agent";
import { Conversation, type Run } from "./conversation";
import { chats, defaultChatId, type Chat, type Event } from "./model";
import { IconButton } from "./shared";
import { Trace } from "./trace";

import { CreateAgent, EngineManager, FirstUse, type CreateDraft } from "./setup";
import { Library } from "./library";
import { engines, exampleProfiles, resourcesFixture, type Profile, type ResourceKind } from "./catalog";

import { initialDocs, Knowledge, Plans, ProjectCreate, ProjectEditor, projectFixture, type Project } from "./organize";
import { Groups, startingGroups } from "./groups";
import {
  BrowserPreview,
  DashboardLogin,
  Devices,
  GlobalSettings,
  globalSections,
  type GlobalSection,
} from "./environment";

type Pane = { trace?: boolean; event?: Event; workspace?: boolean; pending?: number };
const featureTabs: Record<"groups" | "knowledge" | "browser", PilotTab> = {
  groups: { kind: "groups", entity: "", title: "群聊" },
  knowledge: { kind: "knowledge", entity: "", title: "知识库" },
  browser: { kind: "browser", entity: "", title: "浏览器" },
};
const chatTab = (chat: Chat): PilotTab => ({ kind: "chat", entity: chat.id, title: chat.title });

function isSelected(node: TabNode) {
  const parent = node.getParent();
  return parent instanceof TabSetNode && parent.getSelectedNode() === node;
}

type Page =
  | "chat"
  | "trace"
  | "agent"
  | "first"
  | "create"
  | "engines"
  | "library"
  | "projects"
  | "knowledge"
  | "groups"
  | "plans"
  | "devices"
  | "browser"
  | "settings"
  | "dashboard";
const pageLabels: Record<Page, string> = {
  chat: "会话",
  trace: "轨迹",
  agent: "Agent 设置",
  first: "首次使用",
  create: "创建 Agent",
  engines: "引擎配置",
  library: "资源库",
  projects: "项目管理",
  knowledge: "知识库",
  groups: "群聊",
  plans: "计划任务",
  devices: "设备管理",
  browser: "浏览器",
  settings: "全局设置",
  dashboard: "Dashboard",
};

export function Pilot() {
  const [dock] = useState(() => createPilotDock(chatTab(chats[0])));
  const [panes, setPanes] = useState<Record<string, Pane>>({});
  const [groups, setGroups] = useState(startingGroups);
  const [docs, setDocs] = useState(initialDocs);
  const [sessions, setSessions] = useState(chats);
  const [activeId, setActiveId] = useState(defaultChatId);
  const [page, setPage] = useState<Page>("chat");
  const [agentSection, setAgentSection] = useState<AgentSection>("基本设置");
  const [agent, setAgent] = useState<AgentProfile>(initialAgent);
  const [agentIdentity, setAgentIdentity] = useState(0);
  const [firstDraft, setFirstDraft] = useState("");
  const [firstReady, setFirstReady] = useState(false);
  const [createDraft, setCreateDraft] = useState<CreateDraft>({
    name: "代码搭档",
    engine: "Codex",
    profileId: "",
    directory: "~/work/docs-site",
  });
  const [profiles, setProfiles] = useState(exampleProfiles);
  const [firstProfiles, setFirstProfiles] = useState<Profile[]>([]);
  const [engineFromCreate, setEngineFromCreate] = useState(false);
  const [engineSelected, setEngineSelected] = useState("");
  const [resources, setResources] = useState(resourcesFixture);
  const [resourceKind, setResourceKind] = useState<ResourceKind>("Skills");
  const [resourceSelected, setResourceSelected] = useState("");
  const [resourceSearch, setResourceSearch] = useState("");
  const [libraryCreate, setLibraryCreate] = useState(false);
  const [libraryFromAgent, setLibraryFromAgent] = useState(false);
  const [enabledResources, setEnabledResources] = useState(["route", "docs"]);
  const activeProfiles = engineFromCreate ? firstProfiles : profiles;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [unread, setUnread] = useState(() => new Set(["test"]));
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const [projects, setProjects] = useState<Project[]>([projectFixture]);
  const [projectSelected, setProjectSelected] = useState(projectFixture.id);
  const [projectCreate, setProjectCreate] = useState(false);
  const [renameProject, setRenameProject] = useState<Project>();
  const currentProject = projects.find((item) => item.id === projectSelected);
  const [navOpen, setNavOpen] = useState(false);
  const [theme, setTheme] = useState("浅色");
  const [systemDark, setSystemDark] = useState(false);
  const dark = theme === "深色" || (theme === "跟随系统" && systemDark);
  const [settingsSection, setSettingsSection] = useState<GlobalSection>("通用设置");
  const [defaultAgent, setDefaultAgent] = useState("");
  const [interfaceScale, setInterfaceScale] = useState("100");
  const [defaultDirectory, setDefaultDirectory] = useState("~/work/docs-site");
  const [engineFromSettings, setEngineFromSettings] = useState(false);
  const [dashboard, setDashboard] = useState<"desktop" | "login" | "online" | "offline" | "expired">("desktop");
  const webClient = dashboard !== "desktop";
  const hasWorkbench = dashboard === "desktop" || dashboard === "online" || dashboard === "offline";
  const offline = dashboard === "offline";
  const [offlineDrafts, setOfflineDrafts] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!offline) return;
    const prune = () =>
      setOfflineDrafts((current) => {
        const next = Object.fromEntries(
          Object.entries(current).filter(([id]) => {
            const node = dock.getNodeById(id);
            return node instanceof TabNode && isSelected(node);
          }),
        );
        return Object.keys(next).length === Object.keys(current).length ? current : next;
      });
    dock.addChangeListener(prune);
    return () => dock.removeChangeListener(prune);
  }, [dock, offline]);
  const [offlineFirstDraft, setOfflineFirstDraft] = useState<string>();
  const draftKey = (id: string) => (webClient ? "web:" : "desktop:") + id;
  function paneDraftKey(id: string, paneId: string) {
    return paneId === "chat:" + id ? draftKey(id) : draftKey(id) + "@" + paneId;
  }
  const [pendingPulse, setPendingPulse] = useState(0);
  const [notice, setNotice] = useState("");
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState("");
  const [searchIndex, setSearchIndex] = useState(0);
  const nextId = useRef(0);
  const chat = sessions.find((item) => item.id === activeId) ?? sessions[0];
  const conversationView = page === "chat" || page === "trace";
  const dockVisible = conversationView || page === "groups" || page === "knowledge" || page === "browser";
  const widePage = ["knowledge", "groups", "plans", "devices", "browser"].includes(page);
  const searchRows = [
    ...projects
      .filter((item) => !item.archived)
      .map((item) => ({ title: item.name, type: "项目", open: () => openProject(item.id) })),
    ...sessions.map((item) => ({ title: item.title, type: item.group || "会话", open: () => chooseChat(item.id) })),
    { title: agent.name, type: "Agent 设置", open: () => navigate("agent") },
    ...(
      [
        "trace",
        "first",
        "create",
        "engines",
        "library",
        "projects",
        "knowledge",
        "groups",
        "plans",
        "devices",
        "browser",
        "settings",
        "dashboard",
      ] as const
    ).map((view) => ({
      title: pageLabels[view],
      type: "功能页",
      open: () => openPage(view),
    })),
  ].filter((item) => (item.title + item.type).toLowerCase().includes(query.trim().toLowerCase()));

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    return () => document.documentElement.classList.remove("dark");
  }, [dark]);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (hasWorkbench && !event.isComposing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setQuery("");
        setSearchIndex(0);
        setSearch(true);
      }
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [hasWorkbench]);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const media = matchMedia("(prefers-color-scheme: dark)");
    const sync = () => setSystemDark(media.matches);
    sync();
    media.addEventListener?.("change", sync);
    return () => media.removeEventListener?.("change", sync);
  }, []);
  useEffect(() => {
    document.documentElement.style.setProperty("--pilot-scale", String(Number(interfaceScale) / 100));
    return () => {
      document.documentElement.style.removeProperty("--pilot-scale");
    };
  }, [interfaceScale]);
  useEffect(() => () => clearTimeout(timeout.current), []);

  function toast(message: string) {
    setNotice(message);
    clearTimeout(timeout.current);
    timeout.current = setTimeout(() => setNotice(""), 2500);
  }
  function navigate(view: Page) {
    if (offline && view !== page) {
      setOfflineDrafts({});
      setOfflineFirstDraft(undefined);
    }
    setPage(view);
    setNavOpen(false);
    if (view === "chat" || view === "trace") {
      const current = dock.getActiveTabset()?.getSelectedNode();
      if (current?.getConfig().kind !== "chat") openPilotTab(dock, chatTab(chat));
      const opened = dock.getActiveTabset()?.getSelectedNode();
      if (opened?.getConfig().kind === "chat") patchPane(opened.getId(), { trace: view === "trace" });
    } else if (view === "groups" || view === "knowledge" || view === "browser") openPilotTab(dock, featureTabs[view]);
  }
  function openPage(view: Page) {
    if (view === "dashboard") {
      setDashboard("login");
      setSearch(false);
      return;
    }
    if (view === "engines") {
      setEngineFromSettings(false);
      setEngineFromCreate(false);
      setEngineSelected("");
    }
    if (view === "library") setLibraryFromAgent(false);
    navigate(view);
  }
  function chooseChat(id: string, extra = false, newItem?: Chat) {
    if (id !== activeId) setOfflineDrafts({});
    setActiveId(id);
    const target = newItem ?? sessions.find((item) => item.id === id);
    if (target) openPilotTab(dock, chatTab(target), undefined, extra, !extra);
    setPage("chat");
    setNavOpen(false);
  }
  function currentDockPage() {
    const current = dock.getActiveTabset()?.getSelectedNode();
    const kind: PilotTab["kind"] | undefined = current?.getConfig().kind;
    if (kind === "chat" && current instanceof TabNode) {
      const id: string = current.getConfig().entity;
      setActiveId(id);
      setUnread((previous) => (previous.has(id) ? new Set([...previous].filter((item) => item !== id)) : previous));
    }
    if (kind) setPage((prior) => (["chat", "trace", "groups", "knowledge", "browser"].includes(prior) ? kind : prior));
  }
  function openProject(id: string) {
    setProjectSelected(id);
    navigate("projects");
  }
  function changeProject(item: Project) {
    const prior = projects.find((project) => project.id === item.id);
    setProjects((current) =>
      prior ? current.map((project) => (project.id === item.id ? item : project)) : [...current, item],
    );
    if (prior && prior.name !== item.name)
      setSessions((current) =>
        current.map((chat) => (chat.group === prior.name ? { ...chat, group: item.name } : chat)),
      );
  }
  function newChat(project?: Project) {
    const id = "new-" + ++nextId.current;
    const item: Chat = {
      id,
      title: "新会话",
      cwd: project?.cwd || defaultDirectory,
      group: project?.name,
      agent: project?.agent || defaultAgent || undefined,
      events: [],
    };
    setSessions((previous) => [...previous, item]);
    chooseChat(id, false, item);
  }
  function setDraft(target: string, paneId: string, value: string) {
    if (offline) {
      setOfflineDrafts((previous) => ({ ...previous, [paneId]: value }));
      return;
    }
    setDrafts((previous) => ({ ...previous, [paneDraftKey(target, paneId)]: value }));
  }
  function record(target: string, kind: Event["kind"], text: string, nextTurn = false, autoReply = false) {
    const id = "event-" + ++nextId.current;
    setSessions((previous) =>
      previous.map((item) => {
        if (item.id !== target) return item;
        const last = item.events.at(-1);
        const turn = Math.max(1, (last?.turn ?? 0) + (nextTurn || !last ? 1 : 0));
        const at = (last ? Math.max(last.at + (last.duration ?? 0), 38760) : 38759) + 1;
        const event: Event = { id, turn, at, kind, text };
        const reply: Event = {
          id: id + "-reply",
          turn,
          at: at + 3,
          kind: "reply",
          text: "已收到这条示例消息。你可以在轨迹里查看本轮输入和回复。",
        };
        return {
          ...item,
          title: item.title === "新会话" && kind === "user" ? text.replace(/\s+/g, " ").slice(0, 22) : item.title,
          events: [...item.events, event, ...(autoReply ? [reply] : [])],
        };
      }),
    );
  }
  function patchPane(id: string, values: Pane) {
    setPanes((previous) => ({ ...previous, [id]: { ...previous[id], ...values } }));
  }
  function renderDockTab(tab: PilotTab, node: TabNode) {
    function rename(title: string) {
      dock.doAction(Actions.renameTab(node.getId(), title));
    }
    if (tab.kind === "groups")
      return (
        <Groups
          offline={offline}
          visible={dockVisible && isSelected(node)}
          groups={groups}
          setGroups={setGroups}
          entity={tab.entity}
          onFocus={(id) => rename(groups.find((item) => item.id === id)?.name ?? tab.title)}
          openTab={(entity, title) => openPilotTab(dock, { kind: "groups", entity, title }, node.getLayoutId(), true)}
        />
      );
    if (tab.kind === "browser") return <BrowserPreview dashboard={webClient} toast={toast} />;
    if (tab.kind === "knowledge")
      return (
        <Knowledge
          chats={sessions}
          toast={toast}
          docs={docs}
          setDocs={setDocs}
          entity={tab.entity}
          onFocus={(id) => rename(docs.find((item) => item.id === id)?.title ?? tab.title)}
          openTab={(entity, title) =>
            openPilotTab(dock, { kind: "knowledge", entity, title }, node.getLayoutId(), true)
          }
          attach={(id, title) => {
            setDrafts((current) => ({
              ...current,
              [draftKey(id)]: [current[draftKey(id)], "［知识库：" + title + "］"].filter(Boolean).join("\n\n"),
            }));
            chooseChat(id);
            toast("已加入会话草稿");
          }}
        />
      );
    const item = sessions.find((entry) => entry.id === tab.entity);
    if (!item) return null;
    const pane = panes[node.getId()] ?? {};
    const run = runs[item.id];
    const name = item.agent || agent.name;
    const setRun = (value: Run) => setRuns((previous) => ({ ...previous, [item.id]: value }));
    return (
      <section className="pilot-docked-chat" aria-label={item.title}>
        <header className="pilot-window-head">
          {node.getLayoutId() === dock.getRootRow()?.getLayoutId() && (
            <IconButton
              className="pilot-mobile-menu"
              icon={Menu}
              label={navOpen ? "关闭导航" : "打开导航"}
              aria-expanded={navOpen}
              onClick={() => setNavOpen(!navOpen)}
            />
          )}
          <div className="pilot-heading">
            <div className="pilot-breadcrumb">{item.group ?? "工作台 / 会话"}</div>
            <h1>{item.title}</h1>
            <div className="pilot-subheading">
              {name === agent.name ? <button onClick={() => navigate("agent")}>{name}</button> : <span>{name}</span>}
              <span>·</span>
              <span title={item.cwd}>{item.cwd}</span>
            </div>
          </div>
          <div className="pilot-window-actions">
            <nav className="pilot-segment" aria-label="会话视图">
              <button aria-pressed={!pane.trace} onClick={() => patchPane(node.getId(), { trace: false })}>
                会话
              </button>
              <button aria-pressed={!!pane.trace} onClick={() => patchPane(node.getId(), { trace: true })}>
                轨迹
              </button>
            </nav>
            {!pane.trace && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={offline || (run && ["running", "question", "approval"].includes(run.phase))}
                  onClick={() => {
                    setRun({ phase: "approval", queue: run?.queue ?? [] });
                    record(item.id, "user", "请继续验证帮助中心入口。运行定向测试前请先确认。", true);
                    record(item.id, "interaction", "审批请求：pnpm test routes");
                    patchPane(node.getId(), { pending: (pane.pending ?? 0) + 1 });
                  }}
                >
                  演示执行
                </Button>
                <IconButton
                  icon={FileDiff}
                  label={pane.workspace ? "关闭文件工作区" : "打开文件工作区"}
                  aria-pressed={!!pane.workspace}
                  onClick={() => patchPane(node.getId(), { workspace: !pane.workspace })}
                />
              </>
            )}
          </div>
        </header>
        <div className="pilot-page" hidden={pane.trace}>
          <Conversation
            paneId={node.getId()}
            chat={item}
            agent={name}
            draft={
              (offline ? offlineDrafts[node.getId()] : undefined) ?? (drafts[paneDraftKey(item.id, node.getId())] || "")
            }
            offline={offline}
            setDraft={(value) => setDraft(item.id, node.getId(), value)}
            run={run}
            setRun={setRun}
            record={(kind, text) => record(item.id, kind, text)}
            send={(value) => record(item.id, "user", value, true, true)}
            inspect={(event) => patchPane(node.getId(), { trace: true, event })}
            toast={toast}
            workspace={!!pane.workspace}
            closeWorkspace={() => patchPane(node.getId(), { workspace: false })}
            focusPending={(pane.pending ?? 0) + (item.id === activeId ? pendingPulse : 0)}
          />
        </div>
        <div className="pilot-page" hidden={!pane.trace}>
          <Trace events={item.events} selected={pane.event} onSelect={(event) => patchPane(node.getId(), { event })} />
        </div>
      </section>
    );
  }
  const pickSearch = (index: number) => {
    searchRows[index]?.open();
    setSearch(false);
  };
  const navRows = (items: Chat[]) =>
    items.map((item) => {
      const phase = runs[item.id]?.phase;
      return (
        <div className="pilot-nav-chat" key={item.id}>
          <OpenInTab open={() => chooseChat(item.id, true)}>
            <button
              type="button"
              className="pilot-nav-item"
              aria-current={item.id === chat.id && page !== "agent"}
              onClick={() => chooseChat(item.id)}
            >
              <MessageSquare size={15} />
              <span>{item.title}</span>
            </button>
          </OpenInTab>
          {(phase === "approval" || phase === "question") && (
            <button
              className="pilot-pending-dot"
              type="button"
              aria-label={`查看待处理：${item.title}`}
              onClick={() => {
                chooseChat(item.id);
                setPendingPulse((value) => value + 1);
              }}
            />
          )}
        </div>
      );
    });

  if (!hasWorkbench)
    return (
      <DashboardLogin
        key={dashboard}
        expired={dashboard === "expired"}
        login={() => {
          setDashboard("online");
          setSettingsSection("通用设置");
          navigate("chat");
        }}
        desktop={() => {
          setDashboard("desktop");
          navigate("chat");
        }}
      />
    );
  return (
    <div className="pilot-frame" data-wide={widePage || undefined}>
      <nav className="pilot-rail" aria-label="工作台功能">
        <div className="pilot-mark" aria-label="CWB">
          <Sparkles size={17} />
        </div>
        <IconButton
          icon={MessageSquare}
          label="会话"
          aria-current={page === "chat" ? "page" : undefined}
          onClick={() => navigate("chat")}
        />
        <IconButton
          icon={Activity}
          label="轨迹"
          aria-current={page === "trace" ? "page" : undefined}
          onClick={() => navigate("trace")}
        />
        <IconButton
          icon={Bot}
          label="Agent 设置"
          aria-current={page === "agent" ? "page" : undefined}
          onClick={() => navigate("agent")}
        />
        <IconButton
          icon={Compass}
          label="首次使用"
          aria-current={page === "first" || page === "create" ? "page" : undefined}
          onClick={() => navigate("first")}
        />
        <IconButton
          icon={Cpu}
          label="引擎配置"
          aria-current={page === "engines" ? "page" : undefined}
          onClick={() => openPage("engines")}
        />
        <IconButton
          icon={LibraryIcon}
          label="资源库"
          aria-current={page === "library" ? "page" : undefined}
          onClick={() => openPage("library")}
        />
        <IconButton
          icon={Users}
          label="群聊"
          aria-current={page === "groups" ? "page" : undefined}
          onClick={() => navigate("groups")}
        />
        <IconButton
          icon={BookOpen}
          label="知识库"
          aria-current={page === "knowledge" ? "page" : undefined}
          onClick={() => navigate("knowledge")}
        />
        <IconButton
          icon={CalendarClock}
          label="计划任务"
          aria-current={page === "plans" ? "page" : undefined}
          onClick={() => navigate("plans")}
        />
        <IconButton
          icon={Globe2}
          label="浏览器"
          aria-current={page === "browser" ? "page" : undefined}
          onClick={() => navigate("browser")}
        />
        <IconButton
          icon={Monitor}
          label="设备管理"
          aria-current={page === "devices" ? "page" : undefined}
          onClick={() => navigate("devices")}
        />
        <span className="pilot-fill" />
        <IconButton
          icon={Settings}
          label="全局设置"
          aria-current={page === "settings" ? "page" : undefined}
          onClick={() => navigate("settings")}
        />
        <IconButton
          icon={dark ? Sun : Moon}
          label={dark ? "切换浅色主题" : "切换深色主题"}
          onClick={() => setTheme(dark ? "浅色" : "深色")}
        />
      </nav>
      <aside
        className="pilot-nav"
        data-open={navOpen || undefined}
        aria-label={page === "agent" ? "Agent 设置分类" : "项目与会话"}
      >
        <div className="pilot-brand">
          <div>
            <strong>CWB 工作台</strong>
            <small>本地示例</small>
          </div>
          <IconButton
            icon={ArrowUpRight}
            label="打开快速搜索"
            onClick={() => {
              setQuery("");
              setSearchIndex(0);
              setSearch(true);
            }}
          />
        </div>
        {page === "settings" ? (
          <div className="pilot-nav-scroll">
            {globalSections
              .filter((item) => !webClient || item !== "本机服务")
              .map((item) => (
                <button
                  type="button"
                  className="pilot-nav-item"
                  key={item}
                  aria-current={settingsSection === item}
                  onClick={() => {
                    setSettingsSection(item);
                    setNavOpen(false);
                  }}
                >
                  {item}
                </button>
              ))}
            <button
              className="pilot-nav-item"
              onClick={() => {
                setEngineFromSettings(true);
                setEngineFromCreate(false);
                setEngineSelected("");
                navigate("engines");
              }}
            >
              引擎配置
            </button>
            {!webClient && (
              <button className="pilot-nav-item" onClick={() => openPage("dashboard")}>
                Dashboard 预览
              </button>
            )}
          </div>
        ) : page === "engines" ? (
          <div className="pilot-nav-scroll" aria-label="引擎配置列表">
            {engines.map((engine) => (
              <section key={engine}>
                <div className="pilot-nav-label">{engine}</div>
                {!activeProfiles.some((profile) => profile.engine === engine) && (
                  <p className="pilot-nav-empty">暂无配置</p>
                )}
                {activeProfiles
                  .filter((profile) => profile.engine === engine)
                  .map((profile) => (
                    <button
                      type="button"
                      className="pilot-nav-item pilot-nav-record"
                      key={profile.id}
                      aria-current={(engineSelected || activeProfiles[0]?.id) === profile.id}
                      onClick={() => {
                        setEngineSelected(profile.id);
                        setNavOpen(false);
                      }}
                    >
                      <strong>{profile.name}</strong>
                      <small>
                        {profile.model} · {profile.status}
                      </small>
                    </button>
                  ))}
              </section>
            ))}
          </div>
        ) : page === "library" ? (
          <div className="pilot-nav-scroll">
            <div className="pilot-segment">
              {(["Skills", "MCP"] as const).map((kind) => (
                <button
                  key={kind}
                  aria-pressed={kind === resourceKind}
                  onClick={() => {
                    setResourceKind(kind);
                    setResourceSearch("");
                    setResourceSelected("");
                  }}
                >
                  {kind}
                </button>
              ))}
            </div>
            <div className="pilot-library-heading">
              <strong>{resourceKind === "Skills" ? "已登记的 Skill" : "已登记的 MCP"}</strong>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setLibraryCreate(true);
                  setNavOpen(false);
                }}
              >
                {resourceKind === "Skills" ? "登记 Skill" : "登记 MCP"}
              </Button>
            </div>
            <input
              aria-label="搜索资源"
              className="pilot-nav-input"
              value={resourceSearch}
              onChange={(event) => setResourceSearch(event.target.value)}
              placeholder="搜索资源"
            />
            {resources
              .filter((resource) => resource.kind === resourceKind && resource.name.includes(resourceSearch))
              .map((resource) => (
                <button
                  key={resource.id}
                  type="button"
                  className="pilot-nav-item pilot-nav-record"
                  aria-current={
                    (resourceSelected || resources.find((item) => item.kind === resourceKind)?.id) === resource.id
                  }
                  onClick={() => {
                    setResourceSelected(resource.id);
                    setNavOpen(false);
                  }}
                >
                  <strong>{resource.name}</strong>
                  <small>
                    {resource.detail} · {enabledResources.includes(resource.id) ? 1 : 0} 个 Agent
                  </small>
                </button>
              ))}
            {!resources.some(
              (resource) => resource.kind === resourceKind && resource.name.includes(resourceSearch),
            ) && <p className="pilot-nav-empty">暂无匹配资源。</p>}
          </div>
        ) : page === "first" || page === "create" ? (
          <div className="pilot-nav-scroll">
            <button className="pilot-nav-item" onClick={() => navigate("first")}>
              首次使用
            </button>
            <button className="pilot-nav-item" onClick={() => navigate("chat")}>
              返回示例会话
            </button>
          </div>
        ) : page === "agent" ? (
          <div className="pilot-nav-scroll">
            <div className="pilot-nav-label">Agent 设置</div>
            {agentSections.map((section) => (
              <button
                className="pilot-nav-item"
                type="button"
                key={section}
                aria-current={agentSection === section}
                onClick={() => {
                  setAgentSection(section);
                  setNavOpen(false);
                }}
              >
                <Bot size={15} />
                {section}
              </button>
            ))}
          </div>
        ) : (
          <>
            <div className="pilot-nav-controls">
              <button
                className="pilot-search"
                type="button"
                onClick={() => {
                  setQuery("");
                  setSearchIndex(0);
                  setSearch(true);
                }}
              >
                <Search size={15} />
                快速搜索<kbd>⌘ K</kbd>
              </button>
              <Button variant="outline" onClick={() => newChat()}>
                <Plus />
                新会话
              </Button>
            </div>
            <div className="pilot-nav-scroll">
              <div className="pilot-nav-label pilot-title-row">
                <span>项目</span>
                <IconButton icon={Plus} label="新建项目" onClick={() => setProjectCreate(true)} />
              </div>
              {projects
                .filter((item) => !item.archived)
                .map((item) => (
                  <details key={item.id} open className="pilot-project">
                    <summary>
                      <Folder size={16} />
                      {item.name}
                      <ChevronRight size={14} />
                    </summary>
                    {navRows(sessions.filter((session) => session.group === item.name))}
                    <div className="pilot-project-menu">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <IconButton icon={Ellipsis} label={item.name + " 更多操作"} />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent>
                          <DropdownMenuItem onSelect={() => newChat(item)}>新建会话</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => openProject(item.id)}>项目设置</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setRenameProject({ ...item })}>重命名</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => changeProject({ ...item, archived: true })}>
                            归档项目
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </details>
                ))}
              <button className="pilot-nav-item" onClick={() => openProject("")}>
                已归档项目
              </button>
              <div className="pilot-nav-label">最近</div>
              {navRows(sessions.filter((item) => !item.group))}
            </div>
          </>
        )}
        <div className="pilot-device">
          <span className="pilot-device-icon">
            <Bot size={15} />
          </span>
          <div>
            <strong>{webClient ? "主服务" : "本机"}</strong>
            <small data-offline={offline || undefined}>
              <i />
              {offline ? "已断线" : "已连接"}
            </small>
          </div>
        </div>
      </aside>
      <main className="pilot-main">
        {!dockVisible && (
          <header className="pilot-window-head">
            <IconButton
              className="pilot-mobile-menu"
              icon={Menu}
              label={navOpen ? "关闭导航" : "打开导航"}
              aria-expanded={navOpen}
              onClick={() => setNavOpen(!navOpen)}
            />
            {!dockVisible && (
              <div className="pilot-heading">
                <div className="pilot-breadcrumb">工作台</div>
                <h1>{pageLabels[page]}</h1>
              </div>
            )}
          </header>
        )}
        {webClient && (
          <div className="pilot-dashboard-bar" aria-label="Dashboard 连接状态">
            <span>{offline ? "连接已断开。可编辑当前草稿，断线时不保存或发送。" : "Dashboard · 离线预览"}</span>
            <div className="pilot-actions">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  if (offline && offlineFirstDraft !== undefined && page === "first") setFirstDraft(offlineFirstDraft);
                  setOfflineFirstDraft(undefined);
                  if (offline && dockVisible)
                    setDrafts((current) => {
                      const next = { ...current };
                      for (const [id, value] of Object.entries(offlineDrafts)) {
                        const node = dock.getNodeById(id);
                        if (node instanceof TabNode && isSelected(node)) {
                          const tab: PilotTab = node.getConfig();
                          if (tab.kind === "chat") next[paneDraftKey(tab.entity, id)] = value;
                        }
                      }
                      return next;
                    });
                  setOfflineDrafts({});
                  setDashboard(offline ? "online" : "offline");
                }}
              >
                {offline ? "重新连接" : "模拟断线"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setDrafts((current) =>
                    Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith("web:"))),
                  );
                  setDashboard("expired");
                }}
              >
                模拟过期
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setDashboard("desktop")}>
                返回桌面
              </Button>
            </div>
          </div>
        )}
        <div className="pilot-page pilot-dock-page" hidden={!dockVisible}>
          <PilotDock
            model={dock}
            factory={renderDockTab}
            onChange={currentDockPage}
            newChat={() => newChat()}
            items={[
              ...sessions.map(chatTab),
              ...Object.values(featureTabs),
              ...groups.map((item): PilotTab => ({ kind: "groups", entity: item.id, title: item.name })),
              ...docs
                .filter((item) => !item.deleted)
                .map((item): PilotTab => ({ kind: "knowledge", entity: item.id, title: item.title })),
            ]}
            dark={dark}
            status={(tab) => {
              if (tab.kind === "groups" && groups.some((item) => item.id === tab.entity && item.unread)) return "未读";
              const phase = runs[tab.entity]?.phase;
              if (phase === "approval" || phase === "question") return "待处理";
              if (phase === "running") return "运行中";
              if (tab.kind === "chat" && unread.has(tab.entity)) return "未读";
            }}
          />
        </div>
        <div className="pilot-page pilot-agent-page" hidden={page !== "agent"}>
          <Agent
            key={agentIdentity}
            section={agentSection}
            profile={agent}
            profiles={profiles}
            enabled={enabledResources}
            setEnabled={setEnabledResources}
            resources={resources}
            setLibrary={(kind) => {
              setResourceKind(kind);
              setResourceSelected("");
              setResourceSearch("");
              setLibraryFromAgent(true);
              navigate("library");
            }}
            onSave={setAgent}
            toast={toast}
          />
        </div>
        {page === "first" && (
          <div className="pilot-page">
            <FirstUse
              ready={firstReady}
              offline={offline}
              name={agent.name}
              directory={createDraft.directory}
              draft={(offline ? offlineFirstDraft : undefined) ?? firstDraft}
              setDraft={offline ? setOfflineFirstDraft : setFirstDraft}
              create={() => navigate("create")}
              send={() => {
                if (offline) return;
                const id = "new-" + ++nextId.current;
                const text = firstDraft.trim();
                const item: Chat = {
                  id,
                  title: text.slice(0, 22),
                  cwd: createDraft.directory,
                  events: [
                    { id: id + "-user", kind: "user", turn: 1, at: 38760, text },
                    { id: id + "-reply", kind: "reply", turn: 1, at: 38763, text: "已收到第一条示例消息。" },
                  ],
                };
                setSessions((current) => [...current, item]);
                setFirstDraft("");
                chooseChat(id, false, item);
              }}
            />
          </div>
        )}
        {page === "create" && (
          <div className="pilot-page pilot-agent-page">
            <CreateAgent
              draft={createDraft}
              setDraft={setCreateDraft}
              profiles={firstProfiles}
              back={() => navigate("first")}
              enginesPage={() => {
                setEngineFromCreate(true);
                setEngineFromSettings(false);
                setEngineSelected(createDraft.profileId);
                navigate("engines");
              }}
              submit={() => {
                const profile = firstProfiles.find((item) => item.id === createDraft.profileId);
                if (!profile) return;
                setAgent({
                  ...initialAgent,
                  name: createDraft.name.trim(),
                  engine: createDraft.engine,
                  profile: profile.name,
                  model: profile.model,
                });
                setAgentIdentity((value) => value + 1);
                setProfiles((current) => [...current.filter((item) => item.id !== profile.id), profile]);
                setFirstReady(true);
                navigate("first");
              }}
            />
          </div>
        )}
        {page === "engines" && (
          <div className="pilot-page">
            <EngineManager
              key={engineSelected}
              profiles={activeProfiles}
              setProfiles={engineFromCreate ? setFirstProfiles : setProfiles}
              selectedId={engineSelected}
              select={setEngineSelected}
              agent={agent}
              back={
                engineFromCreate
                  ? () => navigate("create")
                  : engineFromSettings
                    ? () => navigate("settings")
                    : undefined
              }
              backLabel={engineFromSettings && !engineFromCreate ? "返回全局设置" : undefined}
            />
          </div>
        )}
        {page === "library" && (
          <div className="pilot-page">
            <Library
              key={resourceKind + resourceSelected}
              kind={resourceKind}
              createRequested={libraryCreate}
              consumeRequest={() => setLibraryCreate(false)}
              resources={resources}
              update={(items) => {
                setResources(items);
                setEnabledResources((current) => current.filter((id) => items.some((item) => item.id === id)));
              }}
              selected={resourceSelected}
              select={setResourceSelected}
              enabled={enabledResources}
              agent={agent.name}
              back={libraryFromAgent ? () => navigate("agent") : undefined}
              toast={toast}
            />
          </div>
        )}
        <div className="pilot-page" hidden={page !== "projects"}>
          <ProjectEditor
            key={projectSelected}
            selected={currentProject}
            update={changeProject}
            projects={projects}
            open={openProject}
            chats={sessions}
            selectChat={(id) => chooseChat(id)}
            newChat={() => newChat(currentProject)}
            toast={toast}
          />
        </div>
        <div className="pilot-page" hidden={page !== "plans"}>
          <Plans chats={sessions} jump={(id) => chooseChat(id)} toast={toast} />
        </div>
        <div className="pilot-page" hidden={page !== "devices"}>
          <Devices dashboard={webClient} toast={toast} />
        </div>
        <div className="pilot-page" hidden={page !== "settings"}>
          <GlobalSettings
            key={String(webClient)}
            section={settingsSection}
            dashboard={webClient}
            directory={defaultDirectory}
            setDirectory={setDefaultDirectory}
            defaultAgent={defaultAgent}
            setDefaultAgent={setDefaultAgent}
            activeAgent={agent.name}
            scale={interfaceScale}
            setScale={setInterfaceScale}
            theme={theme}
            setTheme={setTheme}
            logout={() => {
              setDrafts((current) =>
                Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith("web:"))),
              );
              setDashboard("login");
            }}
            toast={toast}
          />
        </div>
      </main>
      {notice && (
        <div className="pilot-toast" role="status">
          {notice}
        </div>
      )}
      <Dialog
        open={Boolean(renameProject)}
        onOpenChange={(open) => {
          if (!open) setRenameProject(undefined);
        }}
      >
        <DialogContent>
          <DialogTitle>重命名项目</DialogTitle>
          <DialogDescription>已有会话仍保留原工作目录。</DialogDescription>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (renameProject?.name.trim()) {
                changeProject({ ...renameProject, name: renameProject.name.trim() });
                setRenameProject(undefined);
              }
            }}
          >
            <label className="pilot-field">
              新名称
              <input
                required
                value={renameProject?.name || ""}
                onChange={(event) => renameProject && setRenameProject({ ...renameProject, name: event.target.value })}
              />
            </label>
            <Button>保存名称</Button>
          </form>
        </DialogContent>
      </Dialog>
      <ProjectCreate
        open={projectCreate}
        setOpen={setProjectCreate}
        create={(item) => {
          changeProject(item);
          openProject(item.id);
        }}
      />
      <Dialog open={search} onOpenChange={setSearch}>
        <DialogContent>
          <DialogTitle>全局搜索</DialogTitle>
          <DialogDescription>搜索此试点可打开的项目、会话和页面。</DialogDescription>
          <input
            autoFocus
            aria-label="搜索工作台"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSearchIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || !searchRows.length) return;
              if (event.key === "Enter") {
                event.preventDefault();
                pickSearch(searchIndex);
              }
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setSearchIndex(
                  (current) => (current + (event.key === "ArrowDown" ? 1 : searchRows.length - 1)) % searchRows.length,
                );
              }
            }}
          />
          <div className="pilot-search-results">
            {searchRows.map((item, index) => (
              <button
                type="button"
                key={item.title + item.type}
                className="pilot-nav-item"
                aria-current={index === searchIndex}
                onClick={() => pickSearch(index)}
              >
                {item.title}
                <small>{item.type}</small>
              </button>
            ))}
            {!searchRows.length && <p>没有匹配结果。</p>}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
