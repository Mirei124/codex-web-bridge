import { useRef, useState, type Ref } from "react";
import {
  Archive,
  BellOff,
  BellRing,
  Check,
  Ellipsis,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings2,
  SquareArrowOutUpRight,
} from "lucide-react";
import type { GroupSidebarEntry, GroupSidebarMember, GroupSidebarPreferencesPatch } from "@cwb/runtime-core";
import { AgentAvatar } from "./agent-profile";
import { ItemButton, ItemContent, ItemDescription, ItemTitle } from "../components/ui/item";
import { ManagementNavigation } from "../components/ui/management";
import { PanelHeader } from "../components/ui/panel";
import { IconButton } from "../components/ui/icon-button";
import { Input } from "../components/ui/input";
import { ListStatus } from "../components/ui/status";
import { Badge } from "../components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "../components/ui/context-menu";

type Profile = Parameters<typeof AgentAvatar>[0]["agent"];
export function GroupSidebarAvatar({
  name,
  avatar,
  members,
  profile,
  large = false,
}: {
  name: string;
  avatar?: string | null;
  members: readonly GroupSidebarMember[];
  profile(member: GroupSidebarMember): Profile;
  large?: boolean;
}) {
  if (avatar) return <AgentAvatar agent={{ name, avatar }} size={large ? "large" : "default"} />;
  if (!members.length) return <AgentAvatar agent={{ name, avatar: "🐼" }} size={large ? "large" : "default"} />;
  if (members.length === 1) return <AgentAvatar agent={profile(members[0])} size={large ? "large" : "default"} />;
  return (
    <span className="grid shrink-0 grid-cols-2 gap-px" aria-hidden="true">
      {members.slice(0, 4).map((member) => (
        <AgentAvatar
          key={JSON.stringify([member.hostId, member.instanceId, member.agentId])}
          agent={profile(member)}
          size={large ? "default" : "small"}
        />
      ))}
    </span>
  );
}

type GroupSidebarProps = {
  rows: readonly GroupSidebarEntry[];
  searchInput?: Ref<HTMLInputElement>;
  selected?: string;
  ready: boolean;
  loaded?: boolean;
  failed: boolean;
  busy: boolean;
  profile(member: GroupSidebarMember): Profile;
  create(event: React.MouseEvent<HTMLButtonElement>): void;
  reload(): void;
  select(id: string): void;
  openTab?(id: string): void;
  settings(id: string, trigger?: HTMLElement): void;
  update(id: string, patch: GroupSidebarPreferencesPatch): void;
};

const recentTime = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" });
const olderTime = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" });
function timeLabel(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return (date.toDateString() === new Date().toDateString() ? recentTime : olderTime).format(date);
}
const snippet = (text: string) => text.replace(/(\*\*|__|~~)(.+?)\1/g, "$2").replace(/\x60([^\x60]+)\x60/g, "$1");

export function GroupSidebar(props: GroupSidebarProps) {
  const { rows, ready, busy, loaded, failed, create, reload } = props;
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState(false);
  const term = query.trim().toLocaleLowerCase();
  const available = rows.filter((row) => row.preferences.archived === archived);
  const listed = available
    .filter((row) => row.group.name.toLocaleLowerCase().includes(term))
    .sort(
      (a, b) =>
        Number(b.preferences.pinned) - Number(a.preferences.pinned) ||
        (b.latest?.createdAt ?? "").localeCompare(a.latest?.createdAt ?? "") ||
        (b.latest?.sequence ?? 0) - (a.latest?.sequence ?? 0),
    );
  return (
    <ManagementNavigation pageSidebar="groups" className="flex flex-col gap-2" aria-label="群列表">
      <div className="grid items-center gap-2 @max-management-narrow/management:grid-cols-2">
        <PanelHeader
          actions={
            <div className="flex items-center gap-1">
              <IconButton icon={<Plus />} label="新建群聊" tooltip disabled={busy || !ready} onClick={create} />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton icon={<Ellipsis />} label="更多群聊操作" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem disabled={busy || !ready} onSelect={reload}>
                    <RefreshCw />
                    读取群聊状态
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      setArchived(!archived);
                      setQuery("");
                    }}
                  >
                    <Archive />
                    {archived ? "返回群列表" : "查看已归档群聊"}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          }
        >
          <h1>{archived ? "已归档群聊" : "群聊"}</h1>
        </PanelHeader>
        <Input
          type="search"
          className="shrink-0"
          ref={props.searchInput}
          aria-label="搜索群聊"
          placeholder="搜索群聊"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {!failed && !listed.length && (
        <ListStatus
          ready={ready}
          loaded={loaded}
          empty={available.length ? "没有匹配的群聊。" : archived ? "没有已归档的群聊。" : "还没有群聊。"}
        />
      )}
      <ul className="grid min-w-0 gap-1">
        {listed.map((row) => (
          <GroupSidebarRow key={row.group.id} row={row} {...props} />
        ))}
      </ul>
    </ManagementNavigation>
  );
}

function GroupSidebarRow({
  row,
  profile,
  selected,
  busy,
  ready,
  select,
  openTab,
  settings,
  update,
}: Pick<GroupSidebarProps, "profile" | "selected" | "busy" | "ready" | "select" | "openTab" | "settings" | "update"> & {
  row: GroupSidebarEntry;
}) {
  const source = useRef<HTMLButtonElement>(null);
  const { group, preferences, latest } = row;
  const actions = [
    ...(openTab ? [{ label: "在新标签中打开", icon: SquareArrowOutUpRight, run: () => openTab(group.id) }] : []),
    {
      label: preferences.pinned ? "取消置顶" : "置顶群聊",
      icon: preferences.pinned ? PinOff : Pin,
      run: () => update(group.id, { pinned: !preferences.pinned }),
    },
    {
      label: "标为已读",
      icon: Check,
      disabled: !row.unread || !latest,
      run: () => {
        if (latest) update(group.id, { readThrough: latest.sequence });
      },
    },
    {
      label: preferences.muted ? "取消免打扰" : "免打扰",
      icon: preferences.muted ? BellRing : BellOff,
      run: () => update(group.id, { muted: !preferences.muted }),
    },
    {
      label: preferences.archived ? "恢复群聊" : "归档群聊",
      icon: preferences.archived ? RotateCcw : Archive,
      run: () => update(group.id, { archived: !preferences.archived }),
    },
    { label: "群设置", icon: Settings2, run: () => settings(group.id, source.current ?? undefined) },
  ];
  const summary = latest
    ? `${latest.author === "user" ? "我" : (latest.authorName ?? (latest.author === "system" ? "系统" : "成员"))}：${snippet(latest.text)}`
    : "暂无消息";
  return (
    <li className="group relative min-w-0">
      <ContextMenu modal={false}>
        <ContextMenuTrigger asChild>
          <ItemButton
            ref={source}
            size="compact"
            aria-label={group.name}
            title={group.name}
            aria-current={selected === group.id ? "page" : undefined}
            data-selected={selected === group.id || undefined}
            disabled={busy}
            onClick={() => select(group.id)}
            onAuxClick={(event) => {
              if (event.button === 1 && openTab) {
                event.preventDefault();
                openTab(group.id);
              }
            }}
            onKeyDown={(event) => {
              if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
              const target = event.currentTarget;
              const owner = target.ownerDocument.defaultView;
              if (!owner) return;
              event.preventDefault();
              const bounds = target.getBoundingClientRect();
              target.dispatchEvent(
                new owner.MouseEvent("contextmenu", {
                  bubbles: true,
                  cancelable: true,
                  clientX: bounds.left + 8,
                  clientY: bounds.top + 8,
                }),
              );
            }}
          >
            <GroupSidebarAvatar name={group.name} avatar={row.avatar} members={row.members} profile={profile} />
            <ItemContent>
              <div className="flex min-w-0 items-center gap-1">
                <ItemTitle title={group.name} className="min-w-0 flex-1">
                  {group.name}
                </ItemTitle>
                {preferences.pinned && <Pin aria-label="置顶" className="size-3 shrink-0" />}
                {preferences.muted && <BellOff aria-label="免打扰" className="size-3 shrink-0" />}
                {latest && (
                  <time dateTime={latest.createdAt} className="shrink-0">
                    {timeLabel(latest.createdAt)}
                  </time>
                )}
              </div>
              <div className="flex min-w-0 items-center gap-1">
                <ItemDescription title={summary} className="min-w-0 flex-1 truncate">
                  {summary}
                </ItemDescription>
                {row.pending ? (
                  <Badge variant="outline">待处理</Badge>
                ) : group.paused ? (
                  <Badge variant="outline">已暂停</Badge>
                ) : row.running ? (
                  <Badge variant="outline">运行中</Badge>
                ) : null}
                {row.unread > 0 && (
                  <Badge variant={preferences.muted ? "secondary" : "default"} aria-label={`${row.unread} 条未读`}>
                    {preferences.muted ? "•" : Math.min(row.unread, 99) + (row.unread > 99 ? "+" : "")}
                  </Badge>
                )}
              </div>
            </ItemContent>
          </ItemButton>
        </ContextMenuTrigger>
        <ContextMenuContent restoreFocus={() => source.current}>
          {actions.map(({ label, icon: Icon, run, disabled }) => (
            <ContextMenuItem key={label} disabled={!ready || busy || disabled} onSelect={run}>
              <Icon />
              {label}
            </ContextMenuItem>
          ))}
        </ContextMenuContent>
      </ContextMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            icon={<Ellipsis />}
            size="icon-sm"
            label={`${group.name}的更多操作`}
            disabled={busy}
            className="absolute end-1 top-1/2 -translate-y-1/2 invisible group-hover:visible group-focus-within:visible data-[state=open]:visible [@media(pointer:coarse)]:visible"
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {actions.map(({ label, icon: Icon, run, disabled }) => (
            <DropdownMenuItem key={label} disabled={!ready || busy || disabled} onSelect={run}>
              <Icon />
              {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
