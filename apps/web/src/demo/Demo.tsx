import { useEffect, useRef, useState, type ReactNode, type FormEvent } from "react";
import { Icon } from "./Icon";
import { AgentSettings } from "./AgentSettings";
import { ProjectLocationPicker } from "./ProjectLocationPicker";
import {
  enqueue,
  finishJob,
  initialState,
  message,
  time,
  uid,
  type Agent,
  type DemoState,
  type Page,
  type Conversation,
  type Schedule,
} from "./model";

const storageKey = "cwb-interface-demo-v1";
const labels: Record<Page, string> = {
  assistant: "个人助理",
  project: "项目工作区",
  group: "群聊",
  cron: "定时计划",
  devices: "设备",
  library: "资源库",
  agents: "Agent 管理",
  settings: "设置",
};
function readState(): DemoState {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (
      value?.version === 1 &&
      Array.isArray(value.projects) &&
      Array.isArray(value.agents) &&
      Array.isArray(value.conversations) &&
      Array.isArray(value.schedules) &&
      Array.isArray(value.jobs)
    )
      return value;
  } catch {
    /* Demo remains usable when storage is unavailable. */
  }
  return structuredClone(initialState);
}
function Avatar({ agent, small = false }: { agent?: Agent; small?: boolean }) {
  return (
    <span className={`avatar ${agent?.color ?? "neutral"} ${small ? "small" : ""}`}>
      {agent?.id === "assistant" ? <Icon name="sparkle" size={small ? 16 : 22} /> : (agent?.initials ?? "我")}
    </span>
  );
}
function Button({
  children,
  icon,
  onClick,
  primary,
  className = "",
  disabled = false,
}: {
  children?: ReactNode;
  icon?: string;
  onClick?: () => void;
  primary?: boolean;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={`${primary ? "button primary" : "button"} ${className}`}
      onClick={onClick}
      disabled={disabled}
    >
      {icon && <Icon name={icon} size={16} />}
      {children}
    </button>
  );
}
function IconButton({
  icon,
  label,
  onClick,
  active = false,
}: {
  icon: string;
  label: string;
  onClick: () => void;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      className={`icon-button ${active ? "active" : ""}`}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Icon name={icon} />
    </button>
  );
}
function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => {
      if (el?.open) el.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="demo-modal"
      aria-labelledby="modal-title"
      onClose={() => {
        if (!ref.current?.open) onClose();
      }}
    >
      <div className="modal-title">
        <h2 id="modal-title">{title}</h2>
        <IconButton icon="close" label="关闭对话框" onClick={() => ref.current?.close()} />
      </div>
      {children}
    </dialog>
  );
}

export function Demo() {
  const [state, setState] = useState<DemoState>(readState);
  const [page, setPage] = useState<Page>("assistant");
  const [projectId, setProjectId] = useState("website");
  const [conversationId, setConversationId] = useState("home");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [inspector, setInspector] = useState(() => window.innerWidth > 850);
  const [inspectorTab, setInspectorTab] = useState("team");
  const [columns, setColumns] = useState(() => {
    try {
      return sessionStorage.getItem("cwb-demo-columns") === "true";
    } catch {
      return false;
    }
  });
  const [splitWidth, setSplitWidth] = useState(() => {
    try {
      const value = Number(sessionStorage.getItem("cwb-demo-split-width"));
      return value >= 24 && value <= 55 ? value : 36;
    } catch {
      return 36;
    }
  });
  const [modal, setModal] = useState<string | null>(null);
  const [selectedAgent, setSelectedAgent] = useState("lin");
  const [projectDevice, setProjectDevice] = useState("MacBook Pro");
  const [projectDirectory, setProjectDirectory] = useState("/Users/k/Projects/new-project");
  const [conversationAgent, setConversationAgent] = useState("");
  const [toast, setToast] = useState("");
  const [search, setSearch] = useState("");
  const [projectTab, setProjectTab] = useState("chat");
  const [file, setFile] = useState("README.md");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [cronDetail, setCronDetail] = useState<string | null>(null);
  const [libraryTab, setLibraryTab] = useState("skills");
  const [settingsTab, setSettingsTab] = useState("general");
  const [permissions, setPermissions] = useState<Record<string, string>>({});
  const [showHidden, setShowHidden] = useState(false);
  const [resourceEnabled, setResourceEnabled] = useState<Record<string, boolean>>({
    "agent-browser": true,
    filesystem: true,
  });
  const [fileRevision, setFileRevision] = useState(0);
  const [scrollMarker, setScrollMarker] = useState(false);
  const transcript = useRef<HTMLDivElement>(null);
  const executionTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const project =
    projectId === "global"
      ? { id: "global", name: "个人助理工作区", device: "MacBook Pro", directory: "~/.agent-workspace/assistant" }
      : (state.projects.find((item) => item.id === projectId) ?? state.projects[0]);
  const activeId =
    page === "assistant"
      ? "home"
      : page === "group"
        ? conversationId.startsWith("topic-")
          ? conversationId
          : "group"
        : conversationId;
  const conversation = state.conversations.find((item) => item.id === activeId) ?? state.conversations[0];
  const draft = drafts[activeId] ?? "";
  const activeAgent = state.agents.find((item) => item.id === conversation.agentId);
  const busy = state.jobs.filter((item) => item.status === "running" || item.status === "queued");
  const engine = activeAgent?.engine ?? conversation.engine ?? "Codex";
  const permission = permissions[activeId] ?? "按需审批";
  const notify = (text: string) => setToast(text);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      /* Browser storage is optional for a UI demo. */
    }
  }, [state]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 4200);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    try {
      sessionStorage.setItem("cwb-demo-columns", String(columns));
      sessionStorage.setItem("cwb-demo-split-width", String(splitWidth));
    } catch {
      /* Layout persistence is optional. */
    }
  }, [columns, splitWidth]);
  useEffect(
    () => () => {
      executionTimers.current.forEach(clearTimeout);
      executionTimers.current.clear();
    },
    [],
  );
  useEffect(() => {
    const running = state.jobs.filter((item) => item.status === "running");
    for (const [id, timer] of executionTimers.current) {
      if (!running.some((job) => job.id === id)) {
        clearTimeout(timer);
        executionTimers.current.delete(id);
      }
    }
    running.forEach((job) => {
      if (executionTimers.current.has(job.id)) return;
      executionTimers.current.set(
        job.id,
        setTimeout(() => {
          executionTimers.current.delete(job.id);
          setState((previous) => {
            if (previous.jobs.find((item) => item.id === job.id)?.status !== "running") return previous;
            const finished = finishJob(previous, job.id);
            const agent = previous.agents.find((item) => item.id === job.agentId);
            const text =
              job.agentId === "assistant"
                ? "我已经收到，会将这项安排交给合适的 Agent，并在这里汇总进展。你可以在右侧查看团队状态。"
                : `收到。关于「${job.text.slice(0, 48)}${job.text.length > 48 ? "…" : ""}」，我已整理下一步建议。可以先确认范围，再逐步推进。`;
            return {
              ...finished,
              schedules: finished.schedules.map((item) =>
                item.id === job.source
                  ? {
                      ...item,
                      lastRun: `今天 ${time()} · 已完成`,
                      history: [`今天 ${time()} · 模拟执行完成`, ...item.history],
                    }
                  : item,
              ),
              conversations: finished.conversations.map((item) =>
                item.id === job.conversationId
                  ? {
                      ...item,
                      messages: [
                        ...item.messages,
                        message(job.agentId, text, `${agent?.engine ?? "Agent"} · 模拟执行完成`),
                      ],
                    }
                  : item,
              ),
            };
          });
        }, 5000),
      );
    });
  }, [state.jobs]);
  useEffect(() => {
    transcript.current?.scrollTo({ top: transcript.current.scrollHeight, behavior: "smooth" });
  }, [activeId, conversation.messages.length]);
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "k") {
        event.preventDefault();
        setModal("search");
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  useEffect(() => {
    if (page !== "project" && (inspectorTab === "files" || inspectorTab === "git")) setInspectorTab("team");
  }, [page, inspectorTab]);
  useEffect(() => {
    if (modal === "project") {
      setProjectDevice("MacBook Pro");
      setProjectDirectory("/Users/k/Projects/new-project");
    }
    if (modal === "conversation") setConversationAgent("");
  }, [modal]);
  function navigate(next: Page) {
    if (next === "group") setProjectId("website");
    setPage(next);
    setSidebarOpen(false);
  }
  function openAgent(id: string) {
    const agent = state.agents.find((item) => item.id === id);
    if (!agent) return;
    setSelectedAgent(id);
    setProjectId(agent.projectId);
    navigate("agents");
  }
  function openConversation(item: Conversation) {
    setConversationId(item.id);
    if (item.id === "home") navigate("assistant");
    else {
      setProjectId(item.projectId);
      setProjectTab("chat");
      navigate(item.mode === "群聊" || item.mode === "子话题" ? "group" : "project");
    }
  }
  function addMessage(id: string, author: string, text: string) {
    setState((previous) => ({
      ...previous,
      conversations: previous.conversations.map((item) =>
        item.id === id ? { ...item, messages: [...item.messages, message(author, text)] } : item,
      ),
    }));
  }
  function send(priority = false, text = draft) {
    if (!text.trim()) return;
    if (conversation.requiresNewSession) {
      notify("项目目录已更新，请创建新会话；原引擎会话不能在新目录恢复。");
      return;
    }
    const content = text.trim();
    const group = page === "group";
    const mentioned = state.agents.filter(
      (agent) => agent.projectId === conversation.projectId && content.includes(`@${agent.name}`),
    );
    const recipients = group
      ? mentioned.length
        ? mentioned
        : state.groupMode === "assistant"
          ? state.agents.filter((agent) => agent.projectId === conversation.projectId).slice(0, 2)
          : []
      : [activeAgent ?? { ...state.agents[0], id: `session:${activeId}`, name: "通用会话", engine }];
    if (group && !recipients.length) {
      addMessage(activeId, "user", content);
      setDrafts((previous) => ({ ...previous, [activeId]: "" }));
      notify("消息已发送。当前仅 @ 回应，请指定一位 Agent。");
      return;
    }
    if (conversation.projectId === "bridge" && !state.deviceOnline) {
      notify("Dev Server 已离线，请在设备页模拟重新连接后发送。");
      return;
    }
    setState((previous) => {
      let next = {
        ...previous,
        conversations: previous.conversations.map((item) =>
          item.id === activeId ? { ...item, messages: [...item.messages, message("user", content)] } : item,
        ),
      };
      recipients.forEach((agent) => {
        if (agent)
          next = enqueue(
            next,
            { id: uid(), agentId: agent.id, conversationId: activeId, text: content, source: group ? "群聊" : "会话" },
            priority,
          );
      });
      return next;
    });
    setDrafts((previous) => ({ ...previous, [activeId]: "" }));
    if (priority) notify("已优先排入下一次执行；当前执行继续完成。");
  }
  function runSchedule(schedule: Schedule) {
    if (state.jobs.some((job) => job.source === schedule.id && (job.status === "running" || job.status === "queued"))) {
      notify("此计划尚未完成，已合并重复触发。");
      return;
    }
    setState((previous) => {
      const agent = previous.agents.find((item) => item.id === schedule.agentId);
      if (agent?.projectId === "bridge" && !previous.deviceOnline) return previous;
      const id = `cron-${schedule.id}`;
      const conversations = previous.conversations.some((item) => item.id === id)
        ? previous.conversations
        : [
            ...previous.conversations,
            {
              id,
              title: schedule.name,
              projectId: agent?.projectId ?? "global",
              agentId: schedule.agentId,
              mode: "定时执行",
              messages: [],
            },
          ];
      const next = enqueue(
        { ...previous, conversations },
        { id: uid(), agentId: schedule.agentId, conversationId: id, text: schedule.name, source: schedule.id },
      );
      return {
        ...next,
        schedules: next.schedules.map((item) =>
          item.id === schedule.id
            ? {
                ...item,
                lastRun: `今天 ${time()} · 已触发`,
                history: [`今天 ${time()} · 已触发 · 查看 Agent 队列`, ...item.history],
              }
            : item,
        ),
      };
    });
    const agent = state.agents.find((item) => item.id === schedule.agentId);
    notify(
      agent?.projectId === "bridge" && !state.deviceOnline
        ? "执行设备离线，未触发计划。"
        : "已模拟触发计划，调用进入 Agent 串行队列。",
    );
  }
  function createTopic() {
    const id = `topic-${uid()}`;
    setState((previous) => ({
      ...previous,
      conversations: [
        ...previous.conversations,
        {
          id,
          title: "首页案例布局",
          projectId: "website",
          agentId: "lin",
          mode: "子话题",
          messages: [message("chen", "这里单独讨论首页案例布局。成员人设沿用群聊，后续消息保存在这个子话题。")],
        },
      ],
    }));
    setConversationId(id);
    navigate("group");
    notify("已创建独立子话题。");
  }
  function saveForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    if (!name) return;
    if (modal === "project") {
      const id = uid();
      setState((previous) => ({
        ...previous,
        projects: [
          ...previous.projects,
          { id, name, device: String(data.get("device")), directory: String(data.get("directory")) },
        ],
      }));
      setProjectId(id);
      setProjectTab("overview");
      navigate("project");
      notify("项目已创建。");
    } else if (modal === "new-agent") {
      const id = uid();
      setState((previous) => ({
        ...previous,
        agents: [
          ...previous.agents,
          {
            id,
            name,
            projectId,
            role: String(data.get("role")),
            engine: String(data.get("engine")),
            model: "默认模型",
            color: "violet",
            initials: name.slice(0, 1),
            prompt: String(data.get("prompt")),
            memory: "# 长期记忆\n\n暂无记录。",
          },
        ],
      }));
      setSelectedAgent(id);
      navigate("agents");
      notify("Agent 已注册到项目，引擎创建后固定。");
    } else if (modal === "conversation") {
      const id = uid();
      const agentId = String(data.get("agent"));
      const mode = String(data.get("mode"));
      const engine =
        state.agents.find((agent) => agent.id === agentId)?.engine ?? String(data.get("engine") ?? "Codex");
      const item: Conversation = { id, title: name, projectId, agentId, engine, mode, messages: [] };
      setState((previous) => ({ ...previous, conversations: [...previous.conversations, item] }));
      setConversationId(id);
      setProjectTab("chat");
      navigate("project");
      notify(agentId === "" ? "已创建通用会话，使用引擎默认配置。" : "已创建固定人设会话。");
    } else if (modal === "cron") {
      setState((previous) => ({
        ...previous,
        schedules: [
          ...previous.schedules,
          {
            id: uid(),
            name,
            expression: String(data.get("expression")),
            agentId: String(data.get("agent")),
            enabled: true,
            lastRun: "尚未运行",
            history: [],
          },
        ],
      }));
      notify("定时计划已保存。Demo 不会实际按时间执行。");
    }
    setModal(null);
  }
  function agentStatus(id: string) {
    if (state.jobs.some((item) => item.agentId === id && item.status === "running")) return "运行中";
    if (id === "lin" && state.approval === "pending") return "等待审批";
    return "空闲";
  }
  const members = state.agents.filter((agent) => agent.id !== "assistant");
  const title = page === "project" ? project.name : page === "group" ? conversation.title : labels[page];
  return (
    <div className={`demo-app ${state.theme}`}>
      <a className="skip-link" href="#workspace">
        跳到工作区
      </a>
      <aside className="icon-rail" aria-label="主导航">
        <button className="brand-symbol" aria-label="个人助理首页" onClick={() => navigate("assistant")}>
          <Icon name="sparkle" size={23} />
        </button>
        {(
          [
            { page: "assistant", icon: "chat", label: "个人助理" },
            { page: "project", icon: "grid", label: "项目" },
            { page: "group", icon: "users", label: "群聊" },
            { page: "cron", icon: "clock", label: "定时计划" },
            { page: "devices", icon: "monitor", label: "设备" },
            { page: "agents", icon: "sparkle", label: "Agent 管理" },
            { page: "library", icon: "book", label: "资源库" },
          ] as const
        ).map((item) => (
          <button
            key={item.page}
            className={`rail-item ${page === item.page ? "selected" : ""}`}
            aria-label={item.label}
            aria-current={page === item.page ? "page" : undefined}
            title={item.label}
            onClick={() => {
              if (item.page === "group") setConversationId("group");
              if (item.page === "project") {
                setProjectTab("overview");
              }
              navigate(item.page);
            }}
          >
            <Icon name={item.icon} size={21} />
            {item.page === "cron" && <span className="rail-dot" />}
          </button>
        ))}
        <div className="rail-bottom">
          <IconButton
            icon={state.theme === "light" ? "moon" : "sun"}
            label="切换浅色深色"
            onClick={() =>
              setState((previous) => ({ ...previous, theme: previous.theme === "light" ? "dark" : "light" }))
            }
          />
          <IconButton icon="settings" label="设置" active={page === "settings"} onClick={() => navigate("settings")} />
          <span className="user-monogram" title="本地个人工作区">
            K
          </span>
        </div>
      </aside>
      <aside className={`sidebar ${sidebarOpen ? "mobile-open" : ""}`} aria-label="项目与会话">
        <div className="workspace-name">
          <strong>我的工作空间</strong>
          <span className="local-label">本地</span>
          <IconButton icon="plus" label="新建项目" onClick={() => setModal("project")} />
        </div>
        <button
          className="search-trigger"
          onClick={() => {
            setSearch("");
            setModal("search");
          }}
        >
          <Icon name="search" size={15} />
          <span>搜索工作空间</span>
          <kbd>⌘ K</kbd>
        </button>
        <button
          className={`assistant-nav ${page === "assistant" ? "selected" : ""}`}
          onClick={() => navigate("assistant")}
        >
          <Avatar agent={state.agents[0]} small />
          <span>个人助理</span>
          <span className="nav-count">1</span>
        </button>
        <button className="pending-nav" onClick={() => setModal("approval")}>
          <Icon name="bell" size={16} />
          <span>需要我确认</span>
          {state.approval === "pending" && <span className="count-badge">1</span>}
        </button>
        <div className="section-label">
          <span>项目</span>
          <IconButton icon="plus" label="添加项目" onClick={() => setModal("project")} />
        </div>
        <div className="project-navigation">
          {state.projects
            .filter((item) => !item.archived)
            .map((item) => (
              <div key={item.id} className="project-nav-group">
                <button
                  className={`project-nav ${page === "project" && projectId === item.id ? "selected" : ""}`}
                  onClick={() => {
                    setProjectId(item.id);
                    setProjectTab("overview");
                    navigate("project");
                  }}
                >
                  <Icon name="down" size={12} />
                  <Icon name="folder" size={17} />
                  <span>{item.name}</span>
                  <span className={`status-dot ${item.id === "bridge" && !state.deviceOnline ? "offline" : ""}`} />
                </button>
                {state.conversations
                  .filter(
                    (chat) =>
                      chat.projectId === item.id &&
                      chat.mode !== "群聊" &&
                      chat.mode !== "子话题" &&
                      chat.mode !== "定时执行",
                  )
                  .map((chat) => (
                    <button
                      className={`conversation-nav ${page === "project" && activeId === chat.id && projectTab === "chat" ? "selected" : ""}`}
                      key={chat.id}
                      onClick={() => openConversation(chat)}
                    >
                      <span
                        className={`tiny-status ${agentStatus(chat.agentId) === "运行中" ? "running" : agentStatus(chat.agentId) === "等待审批" ? "waiting" : ""}`}
                      />
                      <span>{chat.title}</span>
                    </button>
                  ))}
                {item.id === "website" && (
                  <button
                    className={`conversation-nav ${page === "group" ? "selected" : ""}`}
                    onClick={() => {
                      setConversationId("group");
                      navigate("group");
                    }}
                  >
                    <Icon name="users" size={13} />
                    <span>网站协作讨论</span>
                    <span className="muted">3</span>
                  </button>
                )}
              </div>
            ))}
        </div>
        <div className="section-label">
          <span>最近活跃的 Agent</span>
          <span>{members.length}</span>
        </div>
        <div className="sidebar-agents">
          {members.map((agent) => (
            <button key={agent.id} onClick={() => openAgent(agent.id)}>
              <Avatar agent={agent} small />
              <span>
                {agent.name}
                <small>{agent.role}</small>
              </span>
              <span className={`tiny-status ${agentStatus(agent.id) === "运行中" ? "running" : ""}`} />
            </button>
          ))}
        </div>
        <div className="sidebar-footer">
          <span className="status-dot" />
          <span>{state.deviceOnline ? "2 台设备已连接" : "1 台设备已连接"}</span>
          <button onClick={() => navigate("devices")}>
            管理
            <Icon name="chevron" size={12} />
          </button>
        </div>
      </aside>
      <div className="workspace-shell">
        <header className="topbar">
          <div className="breadcrumb">
            <span className="mobile-menu">
              <IconButton icon="menu" label="展开项目侧栏" onClick={() => setSidebarOpen(!sidebarOpen)} />
            </span>
            <Icon
              name={
                page === "assistant"
                  ? "sparkle"
                  : page === "project"
                    ? "folder"
                    : page === "group"
                      ? "users"
                      : page === "cron"
                        ? "clock"
                        : page === "devices"
                          ? "monitor"
                          : "book"
              }
              size={16}
            />
            <span>{title}</span>
            {(page === "project" || page === "group") && (
              <>
                <Icon name="chevron" size={12} />
                <span className="muted">
                  {page === "group" ? "协作空间" : projectTab === "chat" ? conversation.title : "概览"}
                </span>
              </>
            )}
          </div>
          <div className="topbar-actions">
            <span className="demo-badge">
              <span />
              界面演示
            </span>
            <IconButton
              icon="columns"
              label="切换三列布局"
              active={columns}
              onClick={() => {
                setColumns(!columns);
                setInspector(true);
              }}
            />
            <IconButton
              icon="panel"
              label="显示或隐藏详情栏"
              active={inspector}
              onClick={() => setInspector(!inspector)}
            />
            <IconButton icon="logout" label="演示退出应用" onClick={() => setModal("exit")} />
          </div>
        </header>
        <div className="workspace-body">
          <main id="workspace" className={`main-workspace ${columns ? "three-columns" : ""}`}>
            {page === "assistant" && (
              <div className="chat-surface">
                <div className="assistant-heading">
                  <div className="assistant-mark">
                    <Icon name="sparkle" size={29} />
                  </div>
                  <div>
                    <h1>个人助理</h1>
                    <p>帮你看全局，让合适的 Agent 做合适的事。</p>
                  </div>
                  <button className="quiet-button" onClick={() => openAgent("assistant")}>
                    <Icon name="settings" size={15} />
                    配置助理
                  </button>
                </div>
                <div className="overview-strip">
                  <button
                    onClick={() => {
                      setProjectTab("overview");
                      navigate("project");
                    }}
                  >
                    <span className="metric-number">{state.projects.filter((item) => !item.archived).length}</span>
                    <span>进行中的项目</span>
                    <Icon name="chevron" size={14} />
                  </button>
                  <button
                    onClick={() => {
                      setInspector(true);
                      setInspectorTab("team");
                    }}
                  >
                    <span className="metric-number">{members.length}</span>
                    <span>项目 Agent</span>
                    <span className="mini-avatars">
                      {members.slice(0, 3).map((agent) => (
                        <Avatar key={agent.id} agent={agent} small />
                      ))}
                    </span>
                  </button>
                  <button onClick={() => setModal("approval")}>
                    <span className={`metric-number ${state.approval === "pending" ? "amber-text" : ""}`}>
                      {state.approval === "pending" ? 1 : 0}
                    </span>
                    <span>等待你的确认</span>
                    <span className="tiny-status waiting" />
                  </button>
                </div>
                {renderChat()}
              </div>
            )}
            {page === "project" && (
              <div className="project-surface">
                <div className="page-heading">
                  <div>
                    <div className="heading-icon">
                      <Icon name="folder" size={20} />
                      <h1>{project.name}</h1>
                    </div>
                    <p>
                      <Icon name="monitor" size={13} />
                      {project.device}
                      <span className="separator">/</span>
                      <code>{project.directory}</code>
                      <button className="inline-link" onClick={() => setModal("directory")}>
                        切换目录
                      </button>
                    </p>
                  </div>
                  <Button icon="plus" primary onClick={() => setModal("conversation")}>
                    新建会话
                  </Button>
                </div>
                <div className="tabbar">
                  {[
                    ["overview", "概览"],
                    ["chat", "会话"],
                  ].map(([id, label]) => (
                    <button
                      key={id}
                      className={projectTab === id ? "selected" : ""}
                      onClick={() => {
                        if (
                          id === "chat" &&
                          (conversation.projectId !== projectId ||
                            conversation.mode === "群聊" ||
                            conversation.mode === "子话题")
                        ) {
                          const chat = state.conversations.find(
                            (item) => item.projectId === projectId && item.mode !== "群聊" && item.mode !== "子话题",
                          );
                          if (chat) setConversationId(chat.id);
                          else {
                            setModal("conversation");
                            return;
                          }
                        }
                        setProjectTab(id);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {projectTab === "overview" && (
                  <div className="page-scroll project-overview">
                    <div className="subheading">
                      <h2>
                        项目成员 <span>{state.agents.filter((agent) => agent.projectId === projectId).length}</span>
                      </h2>
                      <Button icon="plus" onClick={() => setModal("new-agent")}>
                        注册 Agent
                      </Button>
                    </div>
                    <div className="member-grid">
                      {state.agents
                        .filter((agent) => agent.projectId === projectId)
                        .map((agent) => (
                          <button className="member-card" key={agent.id} onClick={() => openAgent(agent.id)}>
                            <div className="member-top">
                              <Avatar agent={agent} />
                              <span
                                className={`status-label ${agentStatus(agent.id) === "等待审批" ? "amber-text" : ""}`}
                              >
                                <span
                                  className={`tiny-status ${agentStatus(agent.id) === "运行中" ? "running" : ""}`}
                                />
                                {agentStatus(agent.id)}
                              </span>
                            </div>
                            <strong>{agent.name}</strong>
                            <span>{agent.role}</span>
                            <small>
                              {agent.engine}
                              <span>独立记忆</span>
                            </small>
                          </button>
                        ))}
                      <button className="add-member" onClick={() => setModal("new-agent")}>
                        <Icon name="plus" size={22} />
                        <span>添加新的伙伴</span>
                        <small>为项目配置长期 Agent</small>
                      </button>
                    </div>
                    <div className="subheading">
                      <h2>会话</h2>
                      <span className="muted">引擎原生会话</span>
                    </div>
                    <div className="session-list">
                      {state.conversations
                        .filter(
                          (chat) => chat.projectId === projectId && chat.mode !== "群聊" && chat.mode !== "子话题",
                        )
                        .map((chat) => (
                          <button key={chat.id} onClick={() => openConversation(chat)}>
                            <Icon name={chat.mode === "TUI" ? "terminal" : "chat"} />
                            <div>
                              <strong>{chat.title}</strong>
                              <small>
                                {state.agents.find((agent) => agent.id === chat.agentId)?.name ?? "通用对话"} ·{" "}
                                {chat.mode}
                              </small>
                            </div>
                            <span>{chat.messages.length} 条消息</span>
                            <Icon name="chevron" size={15} />
                          </button>
                        ))}
                    </div>
                    <div className="project-note">
                      <Icon name="book" />
                      <div>
                        <strong>Agent 与会话身份在创建时确定</strong>
                        <p>Agent 引擎固定；更新项目目录后需创建新会话，不在新目录恢复原引擎会话。</p>
                      </div>
                    </div>
                    <div className="project-actions">
                      <Button
                        icon="archive"
                        onClick={() => {
                          setState((previous) => ({
                            ...previous,
                            projects: previous.projects.map((item) =>
                              item.id === projectId ? { ...item, archived: true } : item,
                            ),
                          }));
                          navigate("assistant");
                          notify("项目已归档，可在设置中重置示例恢复。");
                        }}
                      >
                        归档项目
                      </Button>
                    </div>
                  </div>
                )}
                {projectTab === "chat" && renderChat()}
              </div>
            )}
            {page === "group" && (
              <div className="chat-surface group-surface">
                <div className="group-heading">
                  <div>
                    <h1>{conversation.mode === "子话题" ? "首页案例布局" : "网站协作讨论"}</h1>
                    <p>
                      <span className="mini-avatars">
                        {state.agents
                          .filter((agent) => agent.projectId === "website")
                          .map((agent) => (
                            <Avatar key={agent.id} agent={agent} small />
                          ))}
                      </span>
                      你与 {state.agents.filter((agent) => agent.projectId === "website").length} 位 Agent
                    </p>
                  </div>
                  <label className="group-mode">
                    <Icon name="users" size={15} />
                    <select
                      aria-label="群聊回应模式"
                      value={state.groupMode}
                      onChange={(event) =>
                        setState((previous) => ({
                          ...previous,
                          groupMode: event.target.value as DemoState["groupMode"],
                        }))
                      }
                    >
                      <option value="mention">仅 @ 回应</option>
                      <option value="assistant">助理自动分派</option>
                    </select>
                  </label>
                </div>
                <div className="topicbar">
                  <button className={activeId === "group" ? "selected" : ""} onClick={() => setConversationId("group")}>
                    <Icon name="chat" size={14} />
                    群聊
                  </button>
                  {state.conversations
                    .filter((item) => item.mode === "子话题")
                    .map((item) => (
                      <button
                        className={item.id === activeId ? "selected" : ""}
                        key={item.id}
                        onClick={() => setConversationId(item.id)}
                      >
                        <Icon name="hash" size={13} />
                        {item.title}
                      </button>
                    ))}
                  <button onClick={createTopic}>
                    <Icon name="plus" size={14} />
                    新话题
                  </button>
                  {conversation.mode === "子话题" && (
                    <button
                      className="inline-link"
                      onClick={() => {
                        addMessage(
                          "group",
                          "lin",
                          "子话题总结：案例区采用两列布局，以背景、职责、结果组织内容。此消息为演示总结。",
                        );
                        setConversationId("group");
                        notify("总结已回传群聊。");
                      }}
                    >
                      回传总结
                    </button>
                  )}
                </div>
                {renderChat()}
              </div>
            )}
            {page === "cron" && renderCron()}
            {page === "devices" && renderDevices()}
            {page === "library" && renderLibrary()}
            {page === "agents" && (
              <AgentSettings
                agents={state.agents}
                projects={state.projects}
                selectedId={selectedAgent}
                onSelect={(id) => {
                  setSelectedAgent(id);
                  const agent = state.agents.find((item) => item.id === id);
                  if (agent) setProjectId(agent.projectId);
                }}
                onSave={(id, config) => {
                  setState((previous) => ({
                    ...previous,
                    agents: previous.agents.map((agent) => (agent.id === id ? { ...agent, ...config } : agent)),
                  }));
                  notify("Agent 配置已保存，其他 Agent 的配置保持独立。");
                }}
                onCreate={() => {
                  if (projectId === "global") setProjectId(state.projects[0].id);
                  setModal("new-agent");
                }}
                onManageProviders={() => setModal("engine")}
              />
            )}
            {page === "settings" && renderSettings()}
            {columns && (
              <>
                <div
                  className="split-resizer"
                  role="separator"
                  tabIndex={0}
                  aria-label="调整文件分屏宽度"
                  aria-orientation="vertical"
                  aria-valuemin={24}
                  aria-valuemax={55}
                  aria-valuenow={Math.round(splitWidth)}
                  aria-controls="split-file"
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.currentTarget.focus();
                    event.currentTarget.setPointerCapture(event.pointerId);
                  }}
                  onPointerMove={(event) => {
                    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                    const bounds = event.currentTarget.parentElement!.getBoundingClientRect();
                    setSplitWidth(Math.min(55, Math.max(24, ((bounds.right - event.clientX) / bounds.width) * 100)));
                  }}
                  onPointerUp={(event) => event.currentTarget.releasePointerCapture(event.pointerId)}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                      event.preventDefault();
                      setSplitWidth((value) =>
                        Math.min(55, Math.max(24, value + (event.key === "ArrowLeft" ? 2 : -2))),
                      );
                    }
                  }}
                />
                <aside
                  className="split-file-pane"
                  id="split-file"
                  aria-label="分屏文件预览"
                  style={{ width: `${splitWidth}%` }}
                >
                  <div className="pane-title">
                    <Icon name="file" size={15} />
                    <strong>README.md</strong>
                    <IconButton icon="close" label="关闭分屏文件" onClick={() => setColumns(false)} />
                  </div>
                  <div className="split-file-content">
                    <span className="file-language">Markdown · 只读预览</span>
                    <h2>个人网站重构</h2>
                    <p>用清晰的内容，介绍作品背后的思考。</p>
                    <h3>当前方向</h3>
                    <ul>
                      <li>精简个人介绍</li>
                      <li>突出最近的项目案例</li>
                      <li>保持桌面与移动端一致</li>
                    </ul>
                    <h3>协作约定</h3>
                    <p>小林负责前端实现，阿辰负责内容与交互建议。每位 Agent 保持独立会话上下文。</p>
                  </div>
                </aside>
              </>
            )}
          </main>
          {inspector && (
            <aside
              className={`inspector ${inspectorTab === "files" || inspectorTab === "git" ? "project-tools" : ""}`}
              aria-label="工作区详情"
            >
              <div className="inspector-title">
                <h2>工作区动态</h2>
                <IconButton icon="close" label="关闭详情栏" onClick={() => setInspector(false)} />
              </div>
              <div className="inspector-tabs">
                {[
                  ["team", "团队"],
                  ["queue", "执行队列"],
                  ["activity", "动态"],
                  ...(page === "project"
                    ? [
                        ["files", "文件"],
                        ["git", "Git 历史"],
                      ]
                    : []),
                ].map(([id, label]) => (
                  <button
                    key={id}
                    className={inspectorTab === id ? "selected" : ""}
                    onClick={() => setInspectorTab(id)}
                  >
                    {label}
                    {id === "queue" && busy.length > 0 && <span>{busy.length}</span>}
                  </button>
                ))}
              </div>
              <div className="inspector-scroll">
                {page === "project" && inspectorTab === "files" && renderFiles()}
                {page === "project" && inspectorTab === "git" && renderGit()}
                {inspectorTab === "team" && (
                  <>
                    <div className="inspector-label">
                      我的伙伴 <span>{members.length} 位</span>
                    </div>
                    {members.map((agent) => (
                      <button className="team-row" key={agent.id} onClick={() => openAgent(agent.id)}>
                        <Avatar agent={agent} />
                        <div>
                          <strong>
                            {agent.name}
                            <span>{agent.role}</span>
                          </strong>
                          <small>
                            <span
                              className={`tiny-status ${agentStatus(agent.id) === "运行中" ? "running" : agentStatus(agent.id) === "等待审批" ? "waiting" : ""}`}
                            />
                            {agentStatus(agent.id)}
                            <span className="separator">·</span>
                            {agent.engine}
                          </small>
                        </div>
                        <Icon name="chevron" size={13} />
                      </button>
                    ))}
                    <button className="add-agent-row" onClick={() => setModal("new-agent")}>
                      <Icon name="plus" size={16} />
                      注册项目 Agent
                    </button>
                    {state.approval === "pending" && (
                      <div className="approval-preview">
                        <span className="approval-caption">
                          <Icon name="shield" size={15} />
                          需要你的确认
                        </span>
                        <strong>允许运行构建检查？</strong>
                        <p>小林 · 个人网站重构</p>
                        <code>pnpm build</code>
                        <div>
                          <Button onClick={() => setState((previous) => ({ ...previous, approval: "declined" }))}>
                            拒绝
                          </Button>
                          <Button
                            primary
                            onClick={() => {
                              setState((previous) => ({ ...previous, approval: "approved" }));
                              notify("已模拟批准构建检查。");
                            }}
                          >
                            允许执行
                          </Button>
                        </div>
                      </div>
                    )}
                    <div className="inspector-label scheduled-title">
                      接下来的安排
                      <Icon name="clock" size={14} />
                    </div>
                    {state.schedules
                      .filter((item) => item.enabled)
                      .slice(0, 2)
                      .map((item) => (
                        <button
                          className="schedule-preview"
                          key={item.id}
                          onClick={() => {
                            setCronDetail(item.id);
                            navigate("cron");
                          }}
                        >
                          <span className="timeline-point" />
                          <div>
                            <strong>{item.name}</strong>
                            <small>{item.expression === "0 22 * * *" ? "今天 22:00" : "下个工作日 09:00"}</small>
                          </div>
                          <Icon name="chevron" size={12} />
                        </button>
                      ))}
                    <button className="all-schedules" onClick={() => navigate("cron")}>
                      查看全部定时计划
                      <Icon name="chevron" size={13} />
                    </button>
                    <div className="context-note">
                      <Icon name="link" size={15} />
                      <p>
                        使用引擎原生上下文
                        <br />
                        <span>暂不额外同步或注入其他会话。</span>
                      </p>
                    </div>
                  </>
                )}
                {inspectorTab === "queue" && (
                  <>
                    <p className="panel-description">同一 Agent 串行执行。不同 Agent 可各自工作。</p>
                    {busy.length === 0 ? (
                      <div className="empty-state compact">
                        <Icon name="check" size={28} />
                        <h3>队列很清爽</h3>
                        <p>发送消息或手动触发 cron，查看模拟执行。</p>
                      </div>
                    ) : (
                      busy.map((job) => (
                        <div className="queue-item" key={job.id}>
                          <div>
                            <Avatar agent={state.agents.find((agent) => agent.id === job.agentId)} small />
                            <strong>
                              {state.agents.find((agent) => agent.id === job.agentId)?.name ?? "通用会话"}
                            </strong>
                            <span className={`status-label ${job.status === "running" ? "blue-text" : ""}`}>
                              {job.status === "running" ? "执行中" : "排队中"}
                            </span>
                          </div>
                          <p>{job.text}</p>
                          <small>
                            {job.source.startsWith("会话") || job.source === "群聊" ? job.source : "cron"} · 原生会话
                          </small>
                          <Button
                            icon="close"
                            onClick={() => setState((previous) => finishJob(previous, job.id, true))}
                          >
                            取消此项
                          </Button>
                        </div>
                      ))
                    )}
                  </>
                )}
                {inspectorTab === "activity" && (
                  <>
                    <div className="activity-day">今天</div>
                    {[
                      { title: "阿辰完成首页设计建议", text: "个人网站重构", time: "10:24", icon: "check" },
                      { title: "小林请求执行构建检查", text: "等待用户确认", time: "10:18", icon: "shield" },
                      { title: "项目进展汇报已生成", text: "定时计划 · 个人助理", time: "09:00", icon: "clock" },
                    ].map((item) => (
                      <div className="activity-row" key={item.title}>
                        <span>
                          <Icon name={item.icon} size={14} />
                        </span>
                        <div>
                          <strong>{item.title}</strong>
                          <p>{item.text}</p>
                          <small>{item.time}</small>
                        </div>
                      </div>
                    ))}
                    <p className="panel-description">这里展示模拟工作动态，不作为跨会话背景注入。</p>
                  </>
                )}
              </div>
              <div className="inspector-footer">
                <span className="status-dot" />
                仅模拟数据<span>未连接真实服务</span>
              </div>
            </aside>
          )}
        </div>
        <footer className="statusbar">
          <span>
            <span className="status-dot" />
            个人工作空间<span className="status-divider">/</span>所有演示数据仅保存在此浏览器
          </span>
          <button onClick={() => setModal("about")}>
            纯界面 Demo
            <Icon name="expand" size={11} />
          </button>
        </footer>
      </div>
      {toast && (
        <div className="toast" role="status">
          <Icon name="check" size={17} />
          {toast}
          <button aria-label="关闭提示" onClick={() => setToast("")}>
            <Icon name="close" size={14} />
          </button>
        </div>
      )}
      {renderModal()}
    </div>
  );

  function renderChat() {
    const currentJobs = busy.filter((job) => job.conversationId === activeId);
    return (
      <>
        {page === "project" && (
          <div className="session-identity">
            <Icon name="shield" size={13} />
            <span>
              {activeAgent?.name ?? "通用对话"} · {engine}
            </span>
            <span>创建时固定身份与引擎</span>
            <button
              type="button"
              onClick={() => {
                setInspector(true);
                setInspectorTab("files");
              }}
            >
              项目文件
            </button>
          </div>
        )}
        {conversation.requiresNewSession && (
          <div className="session-directory-warning">
            <Icon name="folder" size={15} />
            <span>项目目录已更新。原会话保留历史，不能在新目录继续。</span>
            <button type="button" className="button" onClick={() => setModal("conversation")}>
              创建新会话
            </button>
          </div>
        )}
        <div className="transcript" ref={transcript}>
          <div className="conversation-date">
            <span />
            今天
            <span />
          </div>
          {conversation.mode === "TUI" ? (
            <div className="terminal-preview">
              <div>
                <span className="status-dot" />
                终端会话 · 模拟内容
              </div>
              <pre>{`$ ${activeAgent?.engine.toLowerCase() ?? "codex"}\n\n› 已进入 ${project.directory}\n› 这是只用于预览的终端界面。\n› 通过下方输入框体验消息和串行队列。\n\n_`}</pre>
            </div>
          ) : null}
          {conversation.messages.length === 0 && (
            <div className="empty-state">
              <Icon name="chat" size={30} />
              <h2>从一个想法开始</h2>
              <p>
                {activeAgent
                  ? `与${activeAgent.name}讨论，使用独立会话上下文。`
                  : "这是通用对话，将使用引擎默认初始化配置。"}
              </p>
            </div>
          )}
          {conversation.messages.map((item, index) => (
            <article
              key={item.id}
              className={`message ${item.author === "user" ? "from-user" : "from-agent"}`}
              id={`message-${index}`}
            >
              <Avatar agent={state.agents.find((agent) => agent.id === item.author)} />
              <div className="message-body">
                <div className="message-meta">
                  <strong>
                    {item.author === "user"
                      ? "你"
                      : (state.agents.find((agent) => agent.id === item.author)?.name ?? "Agent")}
                  </strong>
                  {item.author !== "user" && (
                    <span>{state.agents.find((agent) => agent.id === item.author)?.role}</span>
                  )}
                  <time>{item.time}</time>
                </div>
                <div className="message-text">
                  {item.text.split("\n").map((line, i) => (
                    <p key={i}>{line || <br />}</p>
                  ))}
                </div>
                {item.tool && (
                  <details className="tool-detail">
                    <summary>
                      <Icon name="check" size={13} />
                      <span>{item.tool}</span>
                      <Icon name="chevron" size={12} />
                    </summary>
                    <pre>
                      {JSON.stringify(
                        {
                          mode: "demo",
                          input: { project: conversation.projectId },
                          output: "模拟工具结果，无真实文件或远端操作。",
                        },
                        null,
                        2,
                      )}
                    </pre>
                  </details>
                )}
                <div className="message-actions">
                  <button
                    onClick={() => {
                      setDrafts((previous) => ({ ...previous, [activeId]: `引用：${item.text.slice(0, 100)}\n\n` }));
                      notify("已将引用加入输入框。");
                    }}
                  >
                    <Icon name="chat" size={12} />
                    引用
                  </button>
                  {page === "group" && (
                    <button onClick={createTopic}>
                      <Icon name="hash" size={12} />
                      开话题
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
          {page === "assistant" && conversation.messages.length <= 2 && (
            <div className="assistant-suggestions">
              <button
                onClick={() => {
                  setProjectTab("overview");
                  navigate("project");
                }}
              >
                <Icon name="folder" size={17} />
                <span>看看个人网站的进展</span>
                <Icon name="chevron" size={14} />
              </button>
              <button onClick={() => setModal("compose")}>
                <Icon name="users" size={17} />
                <span>为项目组建 Agent 团队</span>
                <Icon name="chevron" size={14} />
              </button>
            </div>
          )}
          {currentJobs
            .filter((job) => job.status === "running")
            .map((job) => (
              <div className="typing-message" key={job.id}>
                <Avatar agent={state.agents.find((agent) => agent.id === job.agentId)} small />
                <span>{state.agents.find((agent) => agent.id === job.agentId)?.name ?? "Agent"}正在整理回复</span>
                <span className="typing-dots">•••</span>
                <button
                  onClick={() => {
                    setState((previous) => finishJob(previous, job.id, true));
                    notify("已停止此次模拟执行。");
                  }}
                >
                  停止
                </button>
              </div>
            ))}
        </div>
        <div className="composer-area">
          {currentJobs.some((job) => job.status === "queued") && (
            <button
              className="queue-banner"
              onClick={() => {
                setInspector(true);
                setInspectorTab("queue");
              }}
            >
              <Icon name="clock" size={14} />
              {currentJobs.filter((job) => job.status === "queued").length} 条消息等待执行
              <Icon name="chevron" size={13} />
            </button>
          )}
          {page === "group" && (
            <div className="mention-shortcuts">
              {state.agents
                .filter((agent) => agent.projectId === "website")
                .map((agent) => (
                  <button
                    key={agent.id}
                    onClick={() =>
                      setDrafts((previous) => ({
                        ...previous,
                        [activeId]: `${previous[activeId] ?? ""}@${agent.name} `,
                      }))
                    }
                  >
                    @{agent.name}
                  </button>
                ))}
              <span>
                {state.groupMode === "mention" ? "@ 一位伙伴，邀请他加入讨论" : "助理会为未指定成员的消息分派 Agent"}
              </span>
            </div>
          )}
          <form
            className="composer"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            <textarea
              aria-label="消息内容"
              placeholder={
                page === "assistant"
                  ? "有什么想推进的事？交给我来协调…"
                  : page === "group"
                    ? "和你的 Agent 团队聊聊…"
                    : "描述你的想法，或 @ 引用伙伴…"
              }
              value={draft}
              onChange={(event) => setDrafts((previous) => ({ ...previous, [activeId]: event.target.value }))}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  send();
                }
              }}
            />
            <div className="composer-toolbar">
              <div>
                <IconButton icon="attach" label="引用文件或图片" onClick={() => setModal("reference")} />
                <button type="button" className="composer-provider" onClick={() => setModal("engine")}>
                  <Icon name="sparkle" size={13} />
                  {engine} · cc-switch
                </button>
                <label className="composer-select permission-select">
                  <Icon name="shield" size={13} />
                  <select
                    aria-label="会话权限"
                    value={permission}
                    onChange={(event) => {
                      setPermissions((previous) => ({ ...previous, [activeId]: event.target.value }));
                      notify("演示权限已修改，真实权限逻辑尚未接入。");
                    }}
                  >
                    <option>按需审批</option>
                    <option>只读</option>
                    <option>允许工作区修改</option>
                  </select>
                </label>
              </div>
              <div>
                {busy.some((job) => job.agentId === (conversation.agentId || `session:${activeId}`)) && (
                  <button type="button" className="insert-button" disabled={!draft.trim()} onClick={() => send(true)}>
                    插入下一轮
                  </button>
                )}
                <button className="send-button" type="submit" aria-label="发送消息" disabled={!draft.trim()}>
                  <Icon name="arrow" size={18} />
                </button>
              </div>
            </div>
          </form>
          <div className="composer-hint">
            <span>模拟对话，不会调用真实模型</span>
            <span>
              Enter 发送<span className="separator">·</span>Shift + Enter 换行
            </span>
          </div>
        </div>
        {conversation.messages.length > 5 && (
          <button
            className="minimap"
            aria-label="跳到最近消息"
            onClick={() => {
              transcript.current?.scrollTo({
                top: scrollMarker ? 0 : transcript.current.scrollHeight,
                behavior: "smooth",
              });
              setScrollMarker(!scrollMarker);
            }}
          >
            {conversation.messages.slice(-10).map((item, index) => (
              <span key={item.id} style={{ width: `${10 + (index % 3) * 4}px` }} />
            ))}
          </button>
        )}
      </>
    );
  }
  function renderFiles() {
    const samples: Record<string, string> = {
      ...(showHidden ? { ".gitignore": "node_modules/\ndist/\n.env\n" } : {}),
      "README.md":
        "# 个人网站\n\n记录作品、想法和持续学习。\n\n## 项目方向\n\n- 简洁的个人介绍\n- 精选项目案例\n- 桌面与移动端一致的阅读体验\n\n## 开发\n\npnpm install\npnpm dev\n\n" +
        (fileRevision ? `最近更新：模拟工具执行后刷新 · 版本 ${fileRevision}` : ""),
      "src/pages/home.tsx":
        "export function Home() {\n  return (\n    <main>\n      <Introduction />\n      <SelectedProjects />\n      <Contact />\n    </main>\n  );\n}\n",
      "src/components/ProjectCard.tsx":
        "type Project = {\n  title: string;\n  description: string;\n};\n\nexport function ProjectCard({ title, description }: Project) {\n  return <article>\n    <h2>{title}</h2>\n    <p>{description}</p>\n  </article>;\n}",
      "docs/design.md":
        "# 首页设计说明\n\n## 内容优先\n\n个人介绍保持简短，重点展示近期的项目案例。\n\n每个案例包括背景、职责和结果。\n\n## 布局\n\n桌面两列，窄屏一列。",
      "首页改动.diff":
        "diff --git a/src/pages/home.tsx b/src/pages/home.tsx\n--- a/src/pages/home.tsx\n+++ b/src/pages/home.tsx\n@@ -3,5 +3,5 @@\n     <main>\n       <Introduction />\n-      <RecentPosts />\n+      <SelectedProjects />\n       <Contact />\n     </main>",
    };
    return (
      <div className="file-browser">
        <div className="file-tree">
          <div className="file-tree-heading">
            项目文件
            <IconButton
              icon="refresh"
              label="模拟工具变更并刷新文件"
              onClick={() => {
                setFileRevision((value) => value + 1);
                setFile("README.md");
                notify("已模拟文件变化并刷新只读预览。");
              }}
            />
          </div>
          {Object.keys(samples).map((name) => (
            <button key={name} className={file === name ? "selected" : ""} onClick={() => setFile(name)}>
              <Icon name={name.endsWith("diff") ? "git" : "file"} size={14} />
              <span>{name}</span>
            </button>
          ))}
          <button className={file === "preview.svg" ? "selected" : ""} onClick={() => setFile("preview.svg")}>
            <Icon name="grid" size={14} />
            preview.svg
          </button>
          <label className="hidden-files">
            <input
              type="checkbox"
              checked={showHidden}
              onChange={(event) => {
                setShowHidden(event.target.checked);
                if (!event.target.checked && file === ".gitignore") setFile("README.md");
              }}
            />
            显示隐藏文件
          </label>
        </div>
        <div className="file-preview">
          <div className="file-preview-title">
            <span>{file}</span>
            <span>
              只读<span className="separator">·</span>示例文件
            </span>
          </div>
          {file === "preview.svg" ? (
            <div className="image-preview">
              <svg role="img" aria-label="个人网站布局示意图" viewBox="0 0 640 400">
                <rect width="640" height="400" rx="14" fill="#f1f3f7" />
                <rect x="35" y="30" width="570" height="340" rx="10" fill="white" />
                <rect x="65" y="65" width="130" height="12" rx="4" fill="#303846" />
                <rect x="65" y="110" width="300" height="26" rx="5" fill="#444e60" />
                <rect x="65" y="151" width="430" height="8" rx="4" fill="#c5cbd6" />
                <rect x="65" y="192" width="245" height="140" rx="8" fill="#e3eaf6" />
                <rect x="330" y="192" width="245" height="140" rx="8" fill="#eee9e0" />
              </svg>
              <p>首页布局示意 · 本地生成的示例图</p>
            </div>
          ) : (
            <pre className={file.endsWith("diff") ? "diff-preview" : "code-preview"}>
              {(samples[file] ?? samples["README.md"]).split("\n").map((line, index) => (
                <div key={index} className={line.startsWith("+") ? "added" : line.startsWith("-") ? "removed" : ""}>
                  <span>{index + 1}</span>
                  <code>{line || " "}</code>
                </div>
              ))}
            </pre>
          )}
        </div>
      </div>
    );
  }
  function renderGit() {
    return (
      <div className="page-scroll">
        <div className="subheading">
          <h2>提交历史</h2>
          <span className="branch-label">
            <Icon name="git" size={14} />
            main
          </span>
        </div>
        <p className="panel-description">只读示例，展示提交和文件差异。</p>
        {[
          { title: "调整首页案例展示顺序", hash: "f82c4d1", person: "小林", ago: "20 分钟前" },
          { title: "整理页面内容与交互说明", hash: "a17d032", person: "阿辰", ago: "1 小时前" },
          { title: "初始化个人网站项目", hash: "398bef0", person: "你", ago: "昨天" },
        ].map((item) => (
          <button
            className="commit-row"
            key={item.hash}
            onClick={() => {
              setInspector(true);
              setInspectorTab("files");
              setFile("首页改动.diff");
            }}
          >
            <span className="commit-point" />
            <div>
              <strong>{item.title}</strong>
              <small>
                {item.person}
                <span className="separator">·</span>
                {item.ago}
              </small>
            </div>
            <code>{item.hash}</code>
            <Icon name="chevron" size={14} />
          </button>
        ))}
      </div>
    );
  }
  function renderCron() {
    const detail = state.schedules.find((item) => item.id === cronDetail);
    return (
      <div className="page-scroll full-page">
        <div className="page-heading">
          <div>
            <h1>定时计划</h1>
            <p>把重复的安排，交给同一个 cron 系统。</p>
          </div>
          <Button icon="plus" primary onClick={() => setModal("cron")}>
            新建计划
          </Button>
        </div>
        <div className="info-banner">
          <Icon name="clock" size={17} />
          <span>本机与远端均由对应服务端执行。错过时补一次，未完成时合并重复触发。</span>
        </div>
        <div className="subheading">
          <h2>
            全部计划 <span>{state.schedules.length}</span>
          </h2>
          <span className="muted">当前时区 · Asia/Shanghai（演示）</span>
        </div>
        <div className="cron-list">
          {state.schedules.map((schedule) => (
            <div className="cron-row" key={schedule.id}>
              <span className={`cron-icon ${schedule.enabled ? "" : "paused"}`}>
                <Icon name="clock" size={20} />
              </span>
              <button
                className="cron-name"
                onClick={() => setCronDetail(cronDetail === schedule.id ? null : schedule.id)}
              >
                <strong>{schedule.name}</strong>
                <small>
                  {state.agents.find((agent) => agent.id === schedule.agentId)?.name} ·{" "}
                  {state.agents.find((agent) => agent.id === schedule.agentId)?.projectId === "bridge"
                    ? "Dev Server"
                    : "MacBook Pro"}
                </small>
              </button>
              <div className="cron-expression">
                <code>{schedule.expression}</code>
                <small>{schedule.lastRun}</small>
              </div>
              <button
                className={`toggle ${schedule.enabled ? "on" : ""}`}
                role="switch"
                aria-label={`启用${schedule.name}`}
                aria-checked={schedule.enabled}
                onClick={() =>
                  setState((previous) => ({
                    ...previous,
                    schedules: previous.schedules.map((item) =>
                      item.id === schedule.id ? { ...item, enabled: !item.enabled } : item,
                    ),
                  }))
                }
              >
                <span />
              </button>
              <IconButton icon="play" label={`立即运行${schedule.name}`} onClick={() => runSchedule(schedule)} />
            </div>
          ))}
        </div>
        {detail && (
          <section className="run-history">
            <div className="subheading">
              <h2>{detail.name} · 运行记录</h2>
              <IconButton icon="close" label="收起运行记录" onClick={() => setCronDetail(null)} />
            </div>
            {detail.history.length ? (
              detail.history.map((run, index) => (
                <div className="history-row" key={index}>
                  <Icon name="clock" size={15} />
                  <span>{run}</span>
                </div>
              ))
            ) : (
              <p className="muted">尚无运行记录，点击播放按钮模拟触发。</p>
            )}
            <Button
              icon="chat"
              onClick={() => {
                const chat = state.conversations.find((item) => item.id === `cron-${detail.id}`);
                if (chat) openConversation(chat);
                else notify("先模拟运行一次计划，即可查看独立执行会话。");
              }}
            >
              查看执行会话
            </Button>
          </section>
        )}
        <div className="empty-footnote">
          <Icon name="shield" size={16} />
          这里只模拟配置、开关与手动触发，不会真正调度操作系统。
        </div>
      </div>
    );
  }
  function renderDevices() {
    return (
      <div className="page-scroll full-page">
        <div className="page-heading">
          <div>
            <h1>设备</h1>
            <p>工作在哪里，Agent 就在哪里。</p>
          </div>
          <Button icon="plus" primary onClick={() => setModal("device")}>
            连接设备
          </Button>
        </div>
        <div className="device-list">
          {[
            {
              name: "MacBook Pro",
              type: "本机",
              address: "当前电脑",
              online: true,
              engine: "Codex、Claude",
              icon: "monitor",
            },
            {
              name: "Dev Server",
              type: "SSH 远端",
              address: "dev@203.0.113.10",
              online: state.deviceOnline,
              engine: "Codex",
              icon: "terminal",
            },
          ].map((device) => (
            <section className="device-card" key={device.name}>
              <div className="device-card-head">
                <span className="device-icon">
                  <Icon name={device.icon} size={26} />
                </span>
                <div>
                  <h2>{device.name}</h2>
                  <p>
                    {device.type}
                    <span className="separator">·</span>
                    {device.address}
                  </p>
                </div>
                <span className={`connection-status ${device.online ? "" : "offline-text"}`}>
                  <span className={`status-dot ${device.online ? "" : "offline"}`} />
                  {device.online ? "已连接" : "已离线"}
                </span>
              </div>
              <div className="device-properties">
                <span>
                  已检测引擎<strong>{device.engine}</strong>
                </span>
                <span>
                  文件浏览<strong>只读预览</strong>
                </span>
                <span>
                  定时调度<strong>{device.type === "本机" ? "由本机服务端执行" : "由远端服务端执行"}</strong>
                </span>
              </div>
              <div className="device-card-footer">
                <span>全部为演示配置</span>
                {device.type !== "本机" ? (
                  <Button
                    icon="refresh"
                    onClick={() => {
                      setState((previous) => ({ ...previous, deviceOnline: !previous.deviceOnline }));
                      notify(device.online ? "已模拟远端离线，未停止任何真实进程。" : "已模拟恢复连接。");
                    }}
                  >
                    {device.online ? "模拟断开" : "模拟重连"}
                  </Button>
                ) : (
                  <Button
                    icon="settings"
                    onClick={() => {
                      setSettingsTab("engines");
                      navigate("settings");
                    }}
                  >
                    引擎设置
                  </Button>
                )}
              </div>
            </section>
          ))}
        </div>
      </div>
    );
  }
  function renderLibrary() {
    const resources =
      libraryTab === "skills"
        ? [
            {
              id: "agent-browser",
              name: "agent-browser",
              desc: "让 Agent 在浏览器中导航、查看和操作网页。",
              icon: "globe",
              meta: "浏览器操作 · 本地 Skill",
            },
            {
              id: "review",
              name: "code-review",
              desc: "检查代码变更，梳理风险和可验证的改进建议。",
              icon: "code",
              meta: "代码审查 · 本地 Skill",
            },
          ]
        : libraryTab === "mcp"
          ? [
              {
                id: "filesystem",
                name: "Filesystem",
                desc: "为 Agent 提供项目目录内的文件读取能力。",
                icon: "folder",
                meta: "stdio · 按 Agent 授权",
              },
            ]
          : [
              {
                id: "frontend",
                name: "前端工程师",
                desc: "熟悉组件设计、可访问性和页面性能，先理解现有实现再做改动。",
                icon: "file",
                meta: "角色提示词 · 可引用",
              },
              {
                id: "coordinator",
                name: "项目协调者",
                desc: "梳理需求与依赖，为合适的 Agent 分派工作并汇总进展。",
                icon: "users",
                meta: "角色提示词 · 可引用",
              },
            ];
    return (
      <div className="page-scroll full-page">
        <div className="page-heading">
          <div>
            <h1>资源库</h1>
            <p>按需为你的 Agent 配置工具、技能和人设。</p>
          </div>
          <Button icon="plus" onClick={() => setModal("resource")}>
            添加资源
          </Button>
        </div>
        <div className="tabbar">
          {[
            ["skills", "Skills"],
            ["mcp", "MCP 服务"],
            ["prompts", "提示词"],
          ].map(([id, label]) => (
            <button key={id} className={libraryTab === id ? "selected" : ""} onClick={() => setLibraryTab(id)}>
              {label}
            </button>
          ))}
        </div>
        <div className="resource-list">
          {resources.map((item) => (
            <div className="resource-row" key={item.id}>
              <span className="resource-icon">
                <Icon name={item.icon} size={23} />
              </span>
              <div>
                <strong>{item.name}</strong>
                <p>{item.desc}</p>
                <small>{item.meta}</small>
              </div>
              <button
                className={`toggle ${resourceEnabled[item.id] ? "on" : ""}`}
                role="switch"
                aria-label={`启用${item.name}`}
                aria-checked={Boolean(resourceEnabled[item.id])}
                onClick={() => setResourceEnabled((previous) => ({ ...previous, [item.id]: !previous[item.id] }))}
              >
                <span />
              </button>
            </div>
          ))}
        </div>
        <p className="empty-footnote">仅展示资源选择与启停，不会安装 Skill 或连接 MCP 服务。</p>
      </div>
    );
  }
  function renderSettings() {
    return (
      <div className="page-scroll full-page">
        <div className="page-heading">
          <div>
            <h1>设置</h1>
            <p>把工作空间调整成你习惯的样子。</p>
          </div>
        </div>
        <div className="tabbar">
          {[
            ["general", "通用"],
            ["engines", "模型与引擎"],
          ].map(([id, label]) => (
            <button key={id} className={settingsTab === id ? "selected" : ""} onClick={() => setSettingsTab(id)}>
              {label}
            </button>
          ))}
        </div>
        {settingsTab === "general" ? (
          <div className="settings-groups">
            <h2>外观</h2>
            <div className="settings-row">
              <div>
                <strong>界面主题</strong>
                <p>为当前浏览器保存浅色或深色偏好。</p>
              </div>
              <select
                aria-label="界面主题"
                value={state.theme}
                onChange={(event) =>
                  setState((previous) => ({ ...previous, theme: event.target.value as DemoState["theme"] }))
                }
              >
                <option value="light">浅色</option>
                <option value="dark">深色</option>
              </select>
            </div>
            <div className="settings-row">
              <div>
                <strong>窗口布局</strong>
                <p>最多三列，Demo 展示并排阅读。</p>
              </div>
              <Button
                icon="columns"
                onClick={() => {
                  setColumns(!columns);
                  setInspector(true);
                }}
              >
                {columns ? "恢复标准布局" : "预览三列"}
              </Button>
            </div>
            <h2>运行与记忆</h2>
            <div className="settings-row">
              <div>
                <strong>Agent 执行方式</strong>
                <p>同一 Agent 串行；上下文暂不做额外处理。</p>
              </div>
              <span className="setting-value">串行执行</span>
            </div>
            <div className="settings-row">
              <div>
                <strong>窗口关闭行为</strong>
                <p>关闭窗口最小化；退出前检查运行中的会话。</p>
              </div>
              <Button onClick={() => setModal("exit")}>预览退出确认</Button>
            </div>
            <h2>演示数据</h2>
            <div className="settings-row">
              <div>
                <strong>恢复初始工作空间</strong>
                <p>清除本浏览器的演示修改，重新体验流程。</p>
              </div>
              <Button onClick={() => setModal("reset")}>重置 Demo</Button>
            </div>
          </div>
        ) : (
          <div className="settings-groups">
            <p className="panel-description">
              首批支持 Codex 和 Claude；服务端直接复用 cc-switch 相关库管理配置，前端只展示和提交操作。
            </p>
            {["Codex", "Claude"].map((engine) => (
              <div className="engine-row" key={engine}>
                <span className="resource-icon">
                  <Icon name={engine === "Codex" ? "code" : "sparkle"} size={22} />
                </span>
                <div>
                  <h2>{engine}</h2>
                  <p>由服务端 cc-switch 适配层提供 · 未接入</p>
                </div>
                <span className="connection-status">
                  <span className="status-dot" />
                  可用
                </span>
                <Button onClick={() => setModal("engine")}>cc-switch 配置</Button>
              </div>
            ))}
            <div className="usage-preview">
              <h2>
                近期用量 <span>模拟数据</span>
              </h2>
              <div className="usage-bars">
                {[35, 60, 48, 83, 65, 43, 72].map((height, i) => (
                  <div key={i}>
                    <span style={{ height: `${height}%` }} />
                    <small>{["一", "二", "三", "四", "五", "六", "日"][i]}</small>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }
  function renderModal() {
    if (!modal) return null;
    const close = () => setModal(null);
    const agentOptions = state.agents.map((agent) => (
      <option key={agent.id} value={agent.id}>
        {agent.name} · {agent.role}
      </option>
    ));
    if (["project", "new-agent", "conversation", "cron"].includes(modal))
      return (
        <Modal
          title={
            modal === "project"
              ? "新建项目"
              : modal === "new-agent"
                ? "注册项目 Agent"
                : modal === "conversation"
                  ? "新建会话"
                  : "新建定时计划"
          }
          onClose={close}
        >
          <form className="modal-form" onSubmit={saveForm}>
            <p className="modal-description">
              {modal === "project"
                ? "一个项目绑定一台设备，组织相关会话与长期 Agent。"
                : modal === "new-agent"
                  ? `为「${project.name}」注册一位保留独立人设与记忆的伙伴。`
                  : modal === "conversation"
                    ? "选择通用对话，或与一位已注册 Agent 开始讨论。"
                    : "所有定时能力使用统一 cron；此处保存演示配置。"}
            </p>
            <label>
              名称
              <input
                autoFocus
                name="name"
                required
                maxLength={60}
                placeholder={
                  modal === "project"
                    ? "例如：新产品发布计划"
                    : modal === "new-agent"
                      ? "例如：小周"
                      : modal === "cron"
                        ? "例如：每周整理项目记忆"
                        : "想讨论什么？"
                }
              />
            </label>
            {modal === "project" && (
              <ProjectLocationPicker
                device={projectDevice}
                directory={projectDirectory}
                onDeviceChange={setProjectDevice}
                onDirectoryChange={setProjectDirectory}
              />
            )}
            {modal === "new-agent" && (
              <>
                <div className="form-columns">
                  <label>
                    角色
                    <input name="role" required placeholder="例如：测试工程师" />
                  </label>
                  <label>
                    引擎
                    <select name="engine">
                      <option>Codex</option>
                      <option>Claude</option>
                    </select>
                  </label>
                </div>
                <label>
                  人设提示词
                  <textarea name="prompt" required rows={4} placeholder="描述这位 Agent 的专长、职责和工作方式…" />
                </label>
              </>
            )}
            {modal === "conversation" && (
              <>
                <label>
                  会话身份
                  <select
                    name="agent"
                    value={conversationAgent}
                    onChange={(event) => setConversationAgent(event.target.value)}
                  >
                    <option value="">通用对话 · 引擎默认配置</option>
                    {state.agents
                      .filter((agent) => agent.projectId === projectId)
                      .map((agent) => (
                        <option value={agent.id} key={agent.id}>
                          {agent.name} · {agent.role}
                        </option>
                      ))}
                  </select>
                </label>
                {conversationAgent ? (
                  <p className="form-note">
                    固定引擎：{state.agents.find((agent) => agent.id === conversationAgent)?.engine}
                  </p>
                ) : (
                  <label>
                    执行引擎
                    <select name="engine">
                      <option>Codex</option>
                      <option>Claude</option>
                    </select>
                  </label>
                )}
                <label>
                  显示模式
                  <select name="mode">
                    <option>结构化</option>
                    <option>TUI</option>
                  </select>
                </label>
                <p className="form-note">会话创建后不能更换 Agent 或引擎。上下文暂使用引擎原生行为。</p>
              </>
            )}
            {modal === "cron" && (
              <>
                <label>
                  cron 表达式
                  <input
                    name="expression"
                    required
                    defaultValue="0 9 * * 1-5"
                    pattern="\S+\s+\S+\s+\S+\s+\S+\s+\S+"
                    title="请输入五段 cron 表达式，以空格分隔"
                  />
                </label>
                <label>
                  执行 Agent<select name="agent">{agentOptions}</select>
                </label>
                <p className="form-note">五段表达式格式检查仅用于 Demo，真实调度校验后续接入。</p>
              </>
            )}
            <div className="modal-actions">
              <Button onClick={close}>取消</Button>
              <button className="button primary" type="submit">
                {modal === "new-agent" ? "注册 Agent" : modal === "cron" ? "保存计划" : "创建"}
              </button>
            </div>
          </form>
        </Modal>
      );
    if (modal === "search") {
      const results = state.conversations.filter((item) =>
        `${item.title} ${state.agents.find((agent) => agent.id === item.agentId)?.name}`.includes(search),
      );
      return (
        <Modal title="搜索工作空间" onClose={close}>
          <div className="modal-form">
            <label className="search-input">
              <Icon name="search" />
              <input
                autoFocus
                type="search"
                aria-label="搜索关键词"
                placeholder="搜索会话或 Agent…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <div className="search-results">
              {results.map((item) => (
                <button
                  key={item.id}
                  onClick={() => {
                    openConversation(item);
                    close();
                  }}
                >
                  <Icon name="chat" size={17} />
                  <span>
                    {item.title}
                    <small>{state.agents.find((agent) => agent.id === item.agentId)?.name ?? "通用对话"}</small>
                  </span>
                  <Icon name="chevron" size={14} />
                </button>
              ))}
              {!results.length && <p className="muted">没有匹配的会话，试试其他关键词。</p>}
            </div>
          </div>
        </Modal>
      );
    }
    if (modal === "approval")
      return (
        <Modal title="需要我确认" onClose={close}>
          <div className="modal-form">
            {state.approval === "pending" ? (
              <>
                <div className="approval-detail-heading">
                  <Icon name="shield" size={24} />
                  <h3>允许运行构建检查？</h3>
                </div>
                <p>小林希望验证个人网站的组件改动。</p>
                <dl className="detail-list">
                  <div>
                    <dt>Agent</dt>
                    <dd>小林 · Codex</dd>
                  </div>
                  <div>
                    <dt>执行设备</dt>
                    <dd>MacBook Pro</dd>
                  </div>
                  <div>
                    <dt>工作目录</dt>
                    <dd>~/Projects/personal-site</dd>
                  </div>
                  <div>
                    <dt>命令</dt>
                    <dd>
                      <code>pnpm build</code>
                    </dd>
                  </div>
                </dl>
                <p className="form-note">这是审批交互演示，不会实际执行命令。</p>
                <div className="modal-actions">
                  <Button
                    onClick={() => {
                      setState((previous) => ({ ...previous, approval: "declined" }));
                      close();
                      notify("已拒绝模拟审批。");
                    }}
                  >
                    拒绝
                  </Button>
                  <Button
                    primary
                    onClick={() => {
                      setState((previous) => ({ ...previous, approval: "approved" }));
                      close();
                      notify("已批准模拟审批。");
                    }}
                  >
                    允许本次执行
                  </Button>
                </div>
              </>
            ) : (
              <div className="empty-state">
                <Icon name="check" size={30} />
                <h3>暂时没有待确认事项</h3>
                <p>审批结果已同步到工作空间。</p>
              </div>
            )}
          </div>
        </Modal>
      );
    if (modal === "directory")
      return (
        <Modal title="更新项目工作目录" onClose={close}>
          <form
            className="modal-form"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              setState((previous) => ({
                ...previous,
                projects: previous.projects.map((item) =>
                  item.id === projectId ? { ...item, directory: String(data.get("directory")) } : item,
                ),
                conversations: previous.conversations.map((item) =>
                  item.projectId === projectId && String(data.get("directory")) !== project.directory
                    ? { ...item, requiresNewSession: true }
                    : item,
                ),
              }));
              close();
              notify("项目默认目录已更新，请创建新会话；原会话仅保留历史。");
            }}
          >
            <label>
              默认工作目录
              <input autoFocus name="directory" required defaultValue={project.directory} />
            </label>
            <p className="form-note">不记录工作目录快照，也不将原引擎会话恢复到新目录。目录变化后，请创建新会话。</p>
            <div className="modal-actions">
              <Button onClick={close}>取消</Button>
              <button className="button primary">保存目录</button>
            </div>
          </form>
        </Modal>
      );
    if (modal === "compose")
      return (
        <Modal title="为项目组建 Agent 团队" onClose={close}>
          <div className="modal-form">
            <p className="modal-description">助理根据项目需要提出组合。以下为模拟建议，不会调用模型。</p>
            <div className="compose-proposal">
              <Avatar agent={state.agents[1]} />
              <div>
                <strong>前端工程师</strong>
                <p>实现页面与组件，检查交互和可访问性。</p>
              </div>
            </div>
            <div className="compose-proposal">
              <Avatar agent={state.agents[2]} />
              <div>
                <strong>产品设计师</strong>
                <p>整理信息层级，协助确认视觉与内容。</p>
              </div>
            </div>
            <label>
              目标项目
              <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
                {state.projects
                  .filter((item) => !item.archived)
                  .map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.name}
                    </option>
                  ))}
              </select>
            </label>
            <div className="modal-actions">
              <Button onClick={close}>取消</Button>
              <Button
                primary
                onClick={() => {
                  const additions = ["前端工程师", "产品设计师"].filter(
                    (role) => !state.agents.some((agent) => agent.projectId === projectId && agent.role === role),
                  );
                  setState((previous) => ({
                    ...previous,
                    agents: [
                      ...previous.agents,
                      ...additions.map((role, index) => ({
                        id: uid(),
                        name: index ? "设计伙伴" : "工程伙伴",
                        role,
                        projectId,
                        engine: index ? "Claude" : "Codex",
                        model: "默认模型",
                        initials: index ? "设" : "工",
                        color: index ? "amber" : "blue",
                        prompt: `你是${role}，协作推进项目。`,
                        memory: "# 长期记忆\n\n暂无记录。",
                      })),
                    ],
                  }));
                  close();
                  setProjectTab("overview");
                  navigate("project");
                  notify(
                    additions.length ? "已确认并注册建议的 Agent 团队。" : "项目已具备这两种角色，直接使用现有成员。",
                  );
                }}
              >
                确认团队配置
              </Button>
            </div>
          </div>
        </Modal>
      );
    if (modal === "exit")
      return (
        <Modal title="退出应用？" onClose={close}>
          <div className="modal-form">
            <p>
              当前有 <strong>{busy.filter((job) => job.status === "running").length}</strong> 项模拟执行、
              <strong>{busy.filter((job) => job.status === "queued").length}</strong> 项排队调用。
            </p>
            {!state.deviceOnline && (
              <div className="info-banner warning">
                <Icon name="monitor" size={18} />
                Dev Server 已离线，无法确认远端是否停止。
              </div>
            )}
            <p className="form-note">真实应用会检查并中断运行。当前只演示确认流程，浏览器窗口不会关闭。</p>
            <div className="modal-actions">
              <Button onClick={close}>继续使用</Button>
              <Button
                primary
                onClick={() => {
                  setState((previous) => ({
                    ...previous,
                    jobs: previous.jobs.map((job) =>
                      job.status === "running" || job.status === "queued" ? { ...job, status: "cancelled" } : job,
                    ),
                  }));
                  close();
                  notify("已结束本地模拟执行。Demo 窗口继续保留。");
                }}
              >
                结束模拟执行
              </Button>
            </div>
          </div>
        </Modal>
      );
    if (modal === "reset")
      return (
        <Modal title="重置演示工作空间？" onClose={close}>
          <div className="modal-form">
            <p>将清除你在此 Demo 中创建的项目、会话、消息和配置，恢复初始示例。</p>
            <div className="modal-actions">
              <button autoFocus className="button" onClick={close}>
                取消
              </button>
              <Button
                primary
                onClick={() => {
                  setState(structuredClone(initialState));
                  setProjectId("website");
                  setConversationId("home");
                  setDrafts({});
                  navigate("assistant");
                  close();
                  notify("已恢复初始演示数据。");
                }}
              >
                确认重置
              </Button>
            </div>
          </div>
        </Modal>
      );
    if (modal === "reference")
      return (
        <Modal title="引用示例资料" onClose={close}>
          <div className="modal-form">
            <p className="modal-description">选择一项加入消息。此 Demo 不读取真实本地文件。</p>
            {["README.md", "src/pages/home.tsx", "preview.svg", project.directory].map((name) => (
              <button
                className="reference-item"
                key={name}
                onClick={() => {
                  setDrafts((previous) => ({ ...previous, [activeId]: `${previous[activeId] ?? ""}[引用：${name}] ` }));
                  close();
                }}
              >
                <Icon name={name.includes("/") ? "folder" : "file"} size={17} />
                {name}
                <Icon name="plus" size={14} />
              </button>
            ))}
          </div>
        </Modal>
      );
    if (modal === "device")
      return (
        <Modal title="连接远端设备" onClose={close}>
          <form
            className="modal-form"
            onSubmit={(event) => {
              event.preventDefault();
              close();
              setState((previous) => ({ ...previous, deviceOnline: true }));
              notify("已模拟连接 Dev Server；未建立实际网络连接。");
            }}
          >
            <p className="modal-description">预览远端 CLI 服务的连接流程。不要输入真实凭据。</p>
            <label>
              设备地址
              <input autoFocus required defaultValue="dev@203.0.113.10" />
            </label>
            <label>
              演示连接 token
              <input required defaultValue="demo-token-not-a-secret" />
            </label>
            <div className="modal-actions">
              <Button onClick={close}>取消</Button>
              <button className="button primary">模拟连接</button>
            </div>
          </form>
        </Modal>
      );
    if (modal === "engine")
      return (
        <Modal title="cc-switch 配置管理" onClose={close}>
          <div className="modal-form">
            <div className="info-banner">
              <Icon name="settings" size={20} />
              <span>Codex 与 Claude 的配置读取、供应商切换由服务端复用 cc-switch 相关库完成。</span>
            </div>
            <dl className="detail-list">
              <div>
                <dt>配置来源</dt>
                <dd>执行设备上的 cc-switch</dd>
              </div>
              <div>
                <dt>当前状态</dt>
                <dd>界面预览 · 尚未接入服务端</dd>
              </div>
              <div>
                <dt>引擎限制</dt>
                <dd>Agent 引擎固定，切换配置不会把 Codex Agent 变成 Claude Agent。</dd>
              </div>
            </dl>
            <p className="form-note">此 Demo 不保存真实 API 密钥，也不实现另一套配置切换逻辑。</p>
            <div className="modal-actions">
              <Button primary onClick={close}>
                返回
              </Button>
            </div>
          </div>
        </Modal>
      );
    if (modal === "resource")
      return (
        <Modal title="添加资源预览" onClose={close}>
          <div className="modal-form">
            <p className="modal-description">资源安装由服务端处理，当前演示在 Agent 页面选择可用 Skills 和 MCP。</p>
            <div className="modal-actions">
              <Button
                primary
                onClick={() => {
                  close();
                  navigate("agents");
                }}
              >
                进入 Agent 配置
              </Button>
            </div>
          </div>
        </Modal>
      );
    return (
      <Modal title="关于界面 Demo" onClose={close}>
        <div className="modal-form">
          <p>这是单用户、多机 Agent 工作台的纯前端体验稿。</p>
          <p>
            可以体验助理、项目、Agent、独立会话、群聊、文件预览、cron
            和审批。全部执行与数据都是模拟，修改保存在本浏览器。
          </p>
          <p className="form-note">模型、SSH、原生窗口、Computer Use 和真实调度尚未接入。</p>
          <div className="modal-actions">
            <Button primary onClick={close}>
              继续体验
            </Button>
          </div>
        </div>
      </Modal>
    );
  }
}
