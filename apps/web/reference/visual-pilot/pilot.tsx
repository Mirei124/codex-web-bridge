import { useEffect, useRef, useState } from "react";
import {
  Activity,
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
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/workbench/components/ui/dialog";
import { Agent, agentSections, initialAgent, type AgentSection } from "./agent";
import { Conversation, type Run } from "./conversation";
import { chats, defaultChatId, type Chat, type Event } from "./model";
import { IconButton } from "./shared";
import { Trace } from "./trace";

type Page = "chat" | "trace" | "agent";

export function Pilot() {
  const [sessions, setSessions] = useState(chats);
  const [activeId, setActiveId] = useState(defaultChatId);
  const [page, setPage] = useState<Page>("chat");
  const [agentSection, setAgentSection] = useState<AgentSection>("基本设置");
  const [agent, setAgent] = useState(initialAgent);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const [workspace, setWorkspace] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [dark, setDark] = useState(false);
  const [selectedTrace, setSelectedTrace] = useState<Event>();
  const [pendingPulse, setPendingPulse] = useState(0);
  const [notice, setNotice] = useState("");
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState("");
  const [searchIndex, setSearchIndex] = useState(0);
  const nextId = useRef(0);
  const chat = sessions.find((item) => item.id === activeId) ?? sessions[0];
  const run = runs[chat.id];
  const searchRows = [
    ...sessions.map((item) => ({ title: item.title, type: item.group || "会话", open: () => chooseChat(item.id) })),
    { title: agent.name, type: "Agent 设置", open: () => navigate("agent") },
    { title: "轨迹", type: "功能页", open: () => navigate("trace") },
  ].filter((item) => (item.title + item.type).toLowerCase().includes(query.trim().toLowerCase()));

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    return () => document.documentElement.classList.remove("dark");
  }, [dark]);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (!event.isComposing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setQuery("");
        setSearchIndex(0);
        setSearch(true);
      }
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);
  useEffect(() => () => clearTimeout(timeout.current), []);

  function toast(message: string) {
    setNotice(message);
    clearTimeout(timeout.current);
    timeout.current = setTimeout(() => setNotice(""), 2500);
  }
  function navigate(view: Page) {
    setPage(view);
    setNavOpen(false);
    if (view !== "trace") setSelectedTrace(undefined);
  }
  function chooseChat(id: string) {
    setActiveId(id);
    navigate("chat");
  }
  function newChat() {
    const id = "new-" + ++nextId.current;
    const item: Chat = { id, title: "新会话", cwd: "~/work/docs-site", events: [] };
    setSessions((previous) => [...previous, item]);
    chooseChat(id);
  }
  function setDraft(value: string) {
    setDrafts((previous) => ({ ...previous, [chat.id]: value }));
  }
  function record(kind: Event["kind"], text: string, nextTurn = false, autoReply = false) {
    const id = "event-" + ++nextId.current;
    const target = chat.id;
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
  function startRun() {
    setRuns((previous) => ({ ...previous, [chat.id]: { phase: "approval", queue: run?.queue || [] } }));
    record("user", "请继续验证帮助中心入口。运行定向测试前请先确认。", true);
    record("interaction", "审批请求：pnpm test routes");
    navigate("chat");
    setPendingPulse((value) => value + 1);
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
          <button
            type="button"
            className="pilot-nav-item"
            aria-current={item.id === chat.id && page !== "agent"}
            onClick={() => chooseChat(item.id)}
          >
            <MessageSquare size={15} />
            <span>{item.title}</span>
          </button>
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

  return (
    <div className="pilot-frame">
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
        <span className="pilot-fill" />
        <IconButton
          icon={dark ? Sun : Moon}
          label={dark ? "切换浅色主题" : "切换深色主题"}
          onClick={() => setDark(!dark)}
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
        {page === "agent" ? (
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
              <Button variant="outline" onClick={newChat}>
                <Plus />
                新会话
              </Button>
            </div>
            <div className="pilot-nav-scroll">
              <div className="pilot-nav-label">项目</div>
              <details open className="pilot-project">
                <summary>
                  <Folder size={16} />
                  文档站改版
                  <ChevronRight size={14} />
                </summary>
                {navRows(sessions.filter((item) => item.group))}
              </details>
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
            <strong>本机</strong>
            <small>
              <i />
              已连接
            </small>
          </div>
        </div>
      </aside>
      <main className="pilot-main">
        <header className="pilot-window-head">
          <IconButton
            className="pilot-mobile-menu"
            icon={Menu}
            label={navOpen ? "关闭导航" : "打开导航"}
            aria-expanded={navOpen}
            onClick={() => setNavOpen(!navOpen)}
          />
          <div className="pilot-heading">
            <div className="pilot-breadcrumb">
              {page === "agent" ? "工作台 / Agent" : (chat.group ?? "工作台 / 会话")}
            </div>
            <h1>{page === "agent" ? "Agent 设置" : chat.title}</h1>
            {page !== "agent" && (
              <div className="pilot-subheading">
                <button type="button" onClick={() => navigate("agent")}>
                  {agent.name}
                </button>
                <span>·</span>
                <span title={chat.cwd}>{chat.cwd}</span>
              </div>
            )}
          </div>
          {page !== "agent" && (
            <div className="pilot-window-actions">
              <nav className="pilot-segment" aria-label="会话视图">
                <button type="button" aria-pressed={page === "chat"} onClick={() => navigate("chat")}>
                  会话
                </button>
                <button type="button" aria-pressed={page === "trace"} onClick={() => navigate("trace")}>
                  轨迹
                </button>
              </nav>
              {page === "chat" && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={startRun}
                    disabled={run && ["running", "question", "approval"].includes(run.phase)}
                  >
                    演示执行
                  </Button>
                  <IconButton
                    icon={FileDiff}
                    label={workspace ? "关闭文件工作区" : "打开文件工作区"}
                    aria-pressed={workspace}
                    onClick={() => setWorkspace(!workspace)}
                  />
                </>
              )}
            </div>
          )}
        </header>
        <div className="pilot-page" hidden={page !== "chat"}>
          <Conversation
            key={chat.id}
            chat={chat}
            agent={agent.name}
            draft={drafts[chat.id] || ""}
            setDraft={setDraft}
            run={run}
            setRun={(value) => setRuns((previous) => ({ ...previous, [chat.id]: value }))}
            record={record}
            send={(text) => {
              record("user", text, true, true);
            }}
            inspect={(event) => {
              setSelectedTrace(event);
              navigate("trace");
            }}
            toast={toast}
            workspace={workspace}
            closeWorkspace={() => setWorkspace(false)}
            focusPending={pendingPulse}
          />
        </div>
        <div className="pilot-page" hidden={page !== "trace"}>
          <Trace events={chat.events} selected={selectedTrace} onSelect={setSelectedTrace} />
        </div>
        <div className="pilot-page pilot-agent-page" hidden={page !== "agent"}>
          <Agent section={agentSection} profile={agent} onSave={setAgent} toast={toast} />
        </div>
      </main>
      {notice && (
        <div className="pilot-toast" role="status">
          {notice}
        </div>
      )}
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
