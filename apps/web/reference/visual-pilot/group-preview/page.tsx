import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Activity,
  Archive,
  ArrowLeft,
  BellOff,
  BookOpen,
  CalendarClock,
  Globe2,
  Library,
  MessageSquare,
  Monitor,
  Moon,
  Settings2,
  Sun,
  Users,
  X,
} from "lucide-react";
import { AgentAvatar } from "@/workbench/features/agent-profile";
import {
  WorkbenchFrame,
  WorkbenchMain,
  WorkbenchRailSurface,
  WorkbenchSidebarSurface,
} from "@/workbench/components/ui/workbench-frame";
import { BrandMark } from "@/workbench/components/ui/status";
import { NavigationAction } from "@/workbench/components/ui/navigation-action";
import { IconButton } from "@/workbench/components/ui/icon-button";
import { Button } from "@/workbench/components/ui/button";
import { Input } from "@/workbench/components/ui/input";
import { ItemButton } from "@/workbench/components/ui/item";
import { Label } from "@/workbench/components/ui/label";
import { Badge } from "@/workbench/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/workbench/components/ui/dialog";
import { GroupDetailTabs, type GroupDetailTab } from "@/workbench/features/group-detail-tabs";
import { DropdownMenuItem } from "@/workbench/components/ui/dropdown-menu";
import { Toaster, toast } from "@/workbench/components/ui/sonner";
import { GroupComposer, type ComposedText, type ComposerInsert, type GroupDraft, type MentionChoice } from "./composer";
import {
  groupsFixture,
  knowledgeFixture,
  personFor,
  privatePaths,
  self,
  type ChatMessage,
  type Group,
} from "./fixtures";
import { Avatars, GroupHeading, GroupNavigation } from "./navigation";
import { MessageQuote, Timeline, type ReadingPosition } from "./timeline";

type Pane =
  | { kind: "group"; tab: GroupDetailTab }
  | { kind: "search" }
  | { kind: "detail"; message: ChatMessage; execution: boolean };
type Draft = GroupDraft & { quote?: ChatMessage["quote"] };
const emptyDraft: Draft = { knowledge: [], attachments: [] };

export function GroupPreview({ empty = false }: { empty?: boolean }) {
  const [groups, setGroups] = useState<Group[]>(() => (empty ? [] : groupsFixture));
  const [selected, setSelected] = useState<string | undefined>(groups[0]?.id);
  const [opened, setOpened] = useState<string[]>(() => (groups[0] ? [groups[0].id] : []));
  const [narrowList, showList] = useState(false);
  const [query, setQuery] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [dark, setDark] = useState(false);
  const [pane, setPane] = useState<Pane>();
  const [jumpId, setJumpId] = useState<{ id: string }>();
  const [insert, setInsert] = useState<ComposerInsert>();
  const [create, setCreate] = useState(false);
  const [groupName, setGroupName] = useState("");
  const sequence = useRef(0);
  const reading = useRef<Record<string, ReadingPosition>>({});
  const paneActivator = useRef<HTMLElement | null>(null);
  const group = groups.find((item) => item.id === selected && !item.archived);
  const draft = group ? (drafts[group.id] ?? emptyDraft) : emptyDraft;

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    return () => document.documentElement.classList.remove("dark");
  }, [dark]);
  useEffect(() => {
    if (!jumpId) return;
    const timer = setTimeout(() => setJumpId(undefined), 1800);
    return () => clearTimeout(timer);
  }, [jumpId]);

  const select = (id: string | undefined, tab = false) => {
    if (id !== selected) {
      setPane(undefined);
      setJumpId(undefined);
      setInsert(undefined);
    }
    setSelected(id);
    showList(false);
    if (tab && id) setOpened((value) => (value.includes(id) ? value : [...value, id]));
    if (id) updateGroup(id, { unread: 0 });
  };
  const updateGroup = (id: string, patch: Partial<Group>) => {
    setGroups((value) => value.map((item) => (item.id === id ? { ...item, ...patch } : item)));
    if (patch.archived) {
      setOpened((value) => value.filter((item) => item !== id));
      if (selected === id) {
        select(groups.find((item) => item.id !== id && !item.archived)?.id);
      }
    }
  };
  const openPane = (value: Pane, invoker?: HTMLElement, toggle = false) => {
    if (
      toggle &&
      pane?.kind === value.kind &&
      (pane.kind !== "group" || (value.kind === "group" && pane.tab === value.tab))
    ) {
      closePane();
      return;
    }
    paneActivator.current = invoker ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setPane(value);
  };
  const closePane = (restore = true) => {
    const invoker = paneActivator.current;
    paneActivator.current = null;
    setPane(undefined);
    if (!restore || !invoker) return;
    const owner = invoker.ownerDocument.defaultView;
    if (!owner) return;
    if (invoker.closest('[aria-label="群聊列表"]') && !invoker.getClientRects().length) showList(true);
    owner.requestAnimationFrame(() => {
      if (invoker.isConnected) invoker.focus({ preventScroll: true });
    });
  };
  const jump = (id: string) => {
    setJumpId({ id });
  };
  const addGroup = (event: FormEvent) => {
    event.preventDefault();
    const name = groupName.trim();
    if (!name) return;
    const id = `created-${++sequence.current}`;
    setGroups((value) => [
      ...value,
      { id, name, members: [self, groupsFixture[0].members[1]], messages: [], routing: "仅 @ 指派" },
    ]);
    select(id, true);
    setCreate(false);
    setGroupName("");
  };

  const choices: MentionChoice[] | undefined = group && [
    { id: "all", label: "所有人", keywords: "all", context: <Users className="size-4 shrink-0" /> },
    ...group.members
      .filter((member) => member.id !== self.id)
      .map((member) => ({
        id: member.id,
        label: member.name,
        keywords: member.id,
        context: <AgentAvatar agent={member} size="small" />,
      })),
    ...privatePaths.map((path) => ({ id: "path:" + path, label: path })),
  ];
  const choicesById = new Map(choices?.map((item) => [item.id, item]));
  const setDraft = (next: Partial<Draft>) => {
    if (group)
      setDrafts((previous) => ({ ...previous, [group.id]: { ...(previous[group.id] ?? emptyDraft), ...next } }));
  };
  const append = (...messages: ChatMessage[]) => {
    if (!group) return;
    setGroups((value) =>
      value.map((item) => (item.id === group.id ? { ...item, messages: [...item.messages, ...messages] } : item)),
    );
  };
  const receive = () => {
    const from = group?.members.find((member) => member.kind === "agent")?.id;
    if (from)
      append({
        id: `incoming-${++sequence.current}`,
        at: Date.now(),
        from,
        text: "补充更新：短窗和键盘访问已复查，结果已记录在发布清单。",
      });
  };
  const send = (content: ComposedText) => {
    if (!group) return;
    const mentioned = content.recipients.includes("all")
      ? group.members.filter((member) => member.kind === "agent").map((member) => member.id)
      : content.recipients.filter((id) => group.members.some((member) => member.id === id && member.kind === "agent"));
    const assistant = group.members.find((member) => member.assistant);
    const targets = mentioned.length ? mentioned : group.routing === "助理分派" && assistant ? [assistant.id] : [];
    const outgoing: ChatMessage = {
      id: `sent-${++sequence.current}`,
      from: self.id,
      text: content.text,
      at: Date.now(),
      quote: draft.quote,
      recipients: content.recipients,
      knowledge: draft.knowledge,
      attachments: draft.attachments,
      ...(content.paths.length && targets.length ? { pathCount: content.paths.length } : {}),
      ...(targets.length
        ? { deliveries: targets.map((id) => ({ member: id, status: personFor(group, id)?.offline ? "离线" : "完成" })) }
        : {}),
    };
    append(outgoing);
    setInsert(undefined);
    setDraft({ quote: undefined });
  };
  const startQuote = (message: ChatMessage, reply: boolean) => {
    if (!group) return;
    const person = personFor(group, message.from);
    setDraft({ quote: { id: message.id, author: person?.name ?? "系统", text: message.text } });
    setInsert(reply && person?.kind === "agent" ? { choice: choicesById.get(person.id) } : { focus: true });
  };

  return (
    <WorkbenchFrame className="@container/groups">
      <Toaster theme={dark ? "dark" : "light"} />
      <aside className="flex w-[var(--brand-rail-width,3.5rem)] shrink-0" aria-label="工作台功能">
        <WorkbenchRailSurface expanded={false}>
          <BrandMark />
          <NavigationAction
            label="会话"
            icon={<MessageSquare />}
            onClick={() => window.location.assign("?view=chat")}
          />
          <NavigationAction label="群聊" icon={<Users />} aria-current="page" onClick={() => showList(true)} />
          <NavigationAction label="浏览器" icon={<Globe2 />} disabled />
          <NavigationAction label="计划任务" icon={<CalendarClock />} disabled />
          <NavigationAction label="知识库" icon={<BookOpen />} disabled />
          <NavigationAction label="资源库" icon={<Library />} disabled />
          <NavigationAction label="Agent 设置" icon={<Settings2 />} disabled />
          <NavigationAction label="设备" icon={<Monitor />} disabled />
          <div className="mt-auto">
            <NavigationAction
              label={dark ? "切换到浅色" : "切换到深色"}
              icon={dark ? <Sun /> : <Moon />}
              onClick={() => setDark(!dark)}
            />
          </div>
        </WorkbenchRailSurface>
      </aside>
      <WorkbenchMain>
        <nav
          aria-label="工作区标签"
          className="flex min-w-0 shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-muted/35 px-2 py-1"
        >
          <Button asChild size="sm" variant="ghost">
            <a href="?view=chat">
              <MessageSquare />
              会话
            </a>
          </Button>
          <Button
            size="sm"
            variant={opened.includes(selected ?? "") ? "ghost" : "secondary"}
            aria-current={opened.includes(selected ?? "") ? undefined : "page"}
            onClick={() => showList(true)}
          >
            <Users />
            群聊
          </Button>
          {opened.map((id) => {
            const tab = groups.find((item) => item.id === id);
            return (
              tab && (
                <div className="flex min-w-0 shrink-0 items-center" key={id}>
                  <Button
                    size="sm"
                    variant={selected === id ? "secondary" : "ghost"}
                    aria-current={selected === id ? "page" : undefined}
                    onClick={() => select(id)}
                  >
                    {tab.name}
                  </Button>
                  {opened.length > 1 && (
                    <IconButton
                      size="icon-sm"
                      label={`关闭 ${tab.name} 标签`}
                      icon={<X />}
                      onClick={() => {
                        const rest = opened.filter((item) => item !== id);
                        setOpened(rest);
                        if (selected === id) select(rest.at(-1)!);
                      }}
                    />
                  )}
                </div>
              )
            );
          })}
        </nav>
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col @min-[48rem]/groups:flex-row">
          <div
            className={`min-h-0 shrink-0 @min-[48rem]/groups:flex @min-[48rem]/groups:w-72 ${narrowList || !group ? "flex w-full" : "hidden"}`}
          >
            <WorkbenchSidebarSurface>
              <GroupNavigation
                groups={groups.filter((item) => !item.archived)}
                selected={selected}
                query={query}
                onQuery={setQuery}
                onSelect={(id) => select(id)}
                onUpdate={updateGroup}
                create={() => setCreate(true)}
                openTab={(id) => select(id, true)}
                settings={(id, invoker) => {
                  select(id);
                  openPane({ kind: "group", tab: "settings" }, invoker);
                }}
                refresh={() => toast.info("已刷新本地样例。")}
              />
            </WorkbenchSidebarSurface>
          </div>
          {group ? (
            <section
              className={`relative min-h-0 min-w-0 flex-1 flex-col @min-[48rem]/groups:flex ${narrowList ? "hidden" : "flex"}`}
              aria-label="当前群聊"
            >
              <GroupHeading
                group={group}
                onBack={() => {
                  closePane(false);
                  showList(true);
                }}
                onSidebar={(kind, trigger) =>
                  openPane(kind === "search" ? { kind } : { kind: "group", tab: kind }, trigger, true)
                }
                open={pane?.kind === "group" ? "members" : pane?.kind}
                receive={receive}
                patch={(value) => updateGroup(group.id, value)}
              />
              <div className="relative flex min-h-0 flex-1">
                <div
                  className={
                    pane
                      ? "invisible flex min-h-0 min-w-0 flex-1 flex-col @min-[68rem]/groups:visible"
                      : "flex min-h-0 min-w-0 flex-1 flex-col"
                  }
                >
                  <Timeline
                    key={group.id}
                    group={group}
                    jumpId={jumpId}
                    position={(reading.current[group.id] ??= { top: 0, following: true, seen: group.messages.length })}
                    actions={{
                      quote: startQuote,
                      details: (message, execution, invoker) =>
                        openPane({ kind: "detail", message, execution }, invoker),
                      jump,
                    }}
                  />
                  <footer className="shrink-0 px-2 pb-2 @min-[36rem]/groups:px-5 @min-[48rem]/groups:pb-4">
                    <GroupComposer
                      key={group.id}
                      choices={choices}
                      draft={draft}
                      update={setDraft}
                      send={send}
                      insert={insert}
                      quote={draft.quote && <MessageQuote quote={draft.quote} jump={jump} />}
                      clearQuote={() => setDraft({ quote: undefined })}
                      knowledgeOptions={knowledgeFixture}
                      settings={
                        <>
                          {(["仅 @ 指派", "助理分派"] as const).map((routing) => (
                            <DropdownMenuItem key={routing} onSelect={() => updateGroup(group.id, { routing })}>
                              {routing === group.routing ? "✓ " : ""}
                              {routing}
                            </DropdownMenuItem>
                          ))}
                        </>
                      }
                      activity={
                        group.activity?.length ? (
                          <div
                            className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-xs text-muted-foreground"
                            aria-label="运行动态"
                          >
                            {group.activity.map(({ member, status }) => (
                              <span key={member} className="flex items-center gap-1">
                                <Activity className="size-3" />
                                {personFor(group, member)?.name} · {status}
                              </span>
                            ))}
                          </div>
                        ) : undefined
                      }
                    />
                  </footer>
                </div>
                {pane && (
                  <GroupSidePane
                    key={`${group.id}-${pane.kind === "detail" ? `${pane.message.id}-${pane.execution}` : pane.kind}`}
                    group={group}
                    pane={pane}
                    close={closePane}
                    jump={jump}
                    changeTab={(tab) => setPane({ kind: "group", tab })}
                    patch={(value) => updateGroup(group.id, value)}
                  />
                )}
              </div>
            </section>
          ) : (
            <section className="grid min-w-0 flex-1 place-items-center" aria-label="尚无群聊">
              <div className="grid justify-items-center gap-3 px-4 text-center">
                <AgentAvatar agent={self} size="large" />
                <h2 className="font-semibold">还没有群聊</h2>
                <Button onClick={() => setCreate(true)}>创建一个群聊</Button>
              </div>
            </section>
          )}
        </div>
      </WorkbenchMain>
      <Dialog open={create} onOpenChange={setCreate}>
        <DialogContent>
          <DialogTitle>新建群聊</DialogTitle>
          <DialogDescription>添加一个本地样例群，包含你和文档助手。</DialogDescription>
          <form onSubmit={addGroup} className="grid gap-3">
            <Label htmlFor="group-preview-name">群名称</Label>
            <Input
              id="group-preview-name"
              value={groupName}
              onChange={(event) => setGroupName(event.target.value)}
              maxLength={120}
              required
            />
            <Button type="submit" disabled={!groupName.trim()} className="justify-self-end">
              创建群聊
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </WorkbenchFrame>
  );
}

function GroupSidePane({
  group,
  pane,
  close,
  jump,
  changeTab,
  patch,
}: {
  group: Group;
  pane: Pane;
  close(restore?: boolean): void;
  jump(id: string): void;
  changeTab(tab: GroupDetailTab): void;
  patch(value: Partial<Group>): void;
}) {
  const [query, setQuery] = useState("");
  const [memberQuery, setMemberQuery] = useState("");
  const focus = useRef<HTMLElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => focus.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  const title =
    pane.kind === "group" ? "群详情" : pane.kind === "search" ? "搜索群消息" : pane.execution ? "执行详情" : "消息详情";
  return (
    <aside
      className="absolute inset-y-0 end-0 z-20 flex w-full max-w-76 min-w-0 flex-col gap-3 overflow-y-auto border-s border-border bg-background p-3 @min-[68rem]/groups:static @min-[68rem]/groups:z-auto @min-[68rem]/groups:w-64 @min-[68rem]/groups:shrink-0"
      aria-label={title}
      ref={focus}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
    >
      <header className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{title}</h3>
        <IconButton label="关闭右栏" icon={<X />} size="icon-sm" onClick={() => close()} />
      </header>
      {pane.kind === "group" && (
        <GroupDetailTabs
          value={pane.tab}
          onChange={changeTab}
          panels={{
            members: (
              <div className="grid gap-3">
                <Input
                  type="search"
                  aria-label="搜索群成员"
                  placeholder="搜索群成员"
                  value={memberQuery}
                  onChange={(event) => setMemberQuery(event.target.value)}
                />
                <ul className="grid gap-3">
                  {group.members
                    .filter((member) => member.name.includes(memberQuery.trim()))
                    .map((member) => (
                      <li key={member.id} className="flex min-w-0 items-center gap-2">
                        <AgentAvatar agent={member} />
                        <div className="min-w-0 wrap-anywhere">
                          <p>{member.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {member.offline
                              ? "离线"
                              : member.assistant
                                ? "群助理"
                                : member.kind === "agent"
                                  ? "Agent"
                                  : "当前用户"}
                          </p>
                        </div>
                      </li>
                    ))}
                </ul>
              </div>
            ),
            collaboration: (
              <div className="grid gap-3">
                {group.activity?.length ? (
                  <ul className="grid gap-2">
                    {group.activity.map(({ member, status }) => (
                      <li key={member} className="flex justify-between gap-2">
                        <span>{personFor(group, member)?.name}</span>
                        <Badge variant="outline">{status}</Badge>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>当前没有执行或待办。</p>
                )}
                <Button type="button" variant="outline" onClick={() => patch({ paused: !group.paused })}>
                  {group.paused ? "继续协作" : "暂停后续协作"}
                </Button>
              </div>
            ),
            settings: (
              <div className="grid gap-3">
                <p>回复模式 · {group.routing ?? "仅 @ 指派"}</p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => patch({ routing: group.routing === "助理分派" ? "仅 @ 指派" : "助理分派" })}
                >
                  {group.routing === "助理分派" ? "改为仅 @ 指派" : "改为助理分派"}
                </Button>
                <Button type="button" variant="outline" onClick={() => patch({ muted: !group.muted })}>
                  {group.muted ? "取消免打扰" : "免打扰"}
                </Button>
              </div>
            ),
          }}
        />
      )}
      {pane.kind === "search" && (
        <>
          <Input
            type="search"
            aria-label="输入群消息关键词"
            placeholder="搜索消息正文"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query.trim() && (
            <div className="grid gap-2">
              {group.messages
                .filter((message) => message.text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
                .map((message) => (
                  <ItemButton
                    size="compact"
                    key={message.id}
                    onClick={() => {
                      close(false);
                      jump(message.id);
                    }}
                  >
                    <span className="line-clamp-2">{message.text}</span>
                  </ItemButton>
                ))}
            </div>
          )}
        </>
      )}
      {pane.kind === "detail" && (
        <div className="grid gap-3">
          <p className="wrap-anywhere text-sm text-muted-foreground">{pane.message.text}</p>
          {!!pane.message.pathCount && (
            <p className="text-xs text-muted-foreground">每位收件人均收到 {pane.message.pathCount} 项私有路径。</p>
          )}
          {pane.message.deliveries?.map(({ member, status }) => (
            <div className="flex items-center justify-between gap-2" key={member}>
              <span>{personFor(group, member)?.name}</span>
              <Badge variant="outline">{status}</Badge>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}
