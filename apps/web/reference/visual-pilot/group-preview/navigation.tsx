import { useRef } from "react";
import { Archive, ChevronDown, RefreshCw, SquareArrowOutUpRight, Settings2 } from "lucide-react";
import { BellOff, Ellipsis, Pin, Plus, Search, Users, UserRoundPlus, Check, AlertCircle } from "lucide-react";
import { AgentAvatar } from "@/workbench/features/agent-profile";
import { Button } from "@/workbench/components/ui/button";
import { IconButton } from "@/workbench/components/ui/icon-button";
import { Input } from "@/workbench/components/ui/input";
import { ItemButton, ItemTitle } from "@/workbench/components/ui/item";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/workbench/components/ui/dropdown-menu";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/workbench/components/ui/context-menu";
import { clock, personFor, type Group, type Person } from "./fixtures";

export function Avatars({ members, stack = false }: { members: readonly Person[]; stack?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={stack ? "flex shrink-0 items-center -space-x-1" : "grid shrink-0 grid-cols-2 gap-px"}
    >
      {members.slice(0, 4).map((member) => (
        <AgentAvatar key={member.id} agent={member} size="small" />
      ))}
      {stack && members.length > 4 && (
        <span className="ms-1.5 text-xs text-muted-foreground">+{members.length - 4}</span>
      )}
    </span>
  );
}

const actions = (group: Group) => [
  { label: group.pinned ? "取消置顶" : "置顶群聊", icon: Pin, update: { pinned: !group.pinned } },
  { label: group.muted ? "取消静音" : "静音群聊", icon: BellOff, update: { muted: !group.muted } },
  { label: "标为已读", icon: Check, update: { unread: 0 }, disabled: !group.unread },
];

export function GroupNavigation({
  groups,
  selected,
  query,
  onQuery,
  onSelect,
  onUpdate,
  create,
  openTab,
  settings,
  refresh,
}: {
  groups: Group[];
  selected?: string;
  query: string;
  onQuery(value: string): void;
  onSelect(id: string): void;
  onUpdate(id: string, patch: Partial<Group>): void;
  create(): void;
  openTab(id: string): void;
  settings(id: string, invoker?: HTMLElement): void;
  refresh(): void;
}) {
  const match = groups
    .filter((group) => group.name.includes(query.trim()))
    .sort(
      (a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (b.messages.at(-1)?.at ?? 0) - (a.messages.at(-1)?.at ?? 0),
    );
  return (
    <nav aria-label="群聊列表" className="flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-hidden px-3 py-3">
      <header className="flex items-center justify-between gap-2">
        <h1 className="truncate text-lg font-semibold">群聊</h1>
        <div className="flex items-center gap-1">
          <IconButton label="新建群聊" icon={<Plus />} size="icon-sm" tooltip onClick={create} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label="更多群聊操作" icon={<Ellipsis />} size="icon-sm" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={refresh}>
                <RefreshCw />
                刷新群列表
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!groups.some((group) => group.unread)}
                onSelect={() => groups.forEach((group) => onUpdate(group.id, { unread: 0 }))}
              >
                <Check />
                全部标为已读
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      <Input
        type="search"
        aria-label="搜索群聊"
        placeholder="搜索群聊"
        value={query}
        onChange={(event) => onQuery(event.target.value)}
      />
      <ul className="flex min-h-0 flex-1 list-none flex-col gap-0.5 overflow-y-auto px-0.5">
        {match.map((group) => {
          const latest = group.messages.at(-1);
          const attention = group.activity?.some((item) => item.status === "等待审批");
          const records = [
            { label: "在新标签打开", icon: SquareArrowOutUpRight, run: () => openTab(group.id), disabled: false },
            ...actions(group).map(({ label, icon, update, disabled }) => ({
              label,
              icon,
              run: () => onUpdate(group.id, update),
              disabled,
            })),
            {
              label: "群设置",
              icon: Settings2,
              run: () =>
                settings(
                  group.id,
                  document.querySelector<HTMLElement>('[data-preview-group="' + group.id + '"]') ?? undefined,
                ),
              disabled: false,
            },
            { label: "归档群聊", icon: Archive, run: () => onUpdate(group.id, { archived: true }), disabled: false },
          ];
          return (
            <li key={group.id} className="group relative flex min-w-0 items-center">
              <ContextMenu>
                <ContextMenuTrigger asChild>
                  <ItemButton
                    size="compact"
                    className="gap-2.5"
                    aria-current={group.id === selected ? "page" : undefined}
                    aria-label={group.name}
                    data-preview-group={group.id}
                    onClick={() => onSelect(group.id)}
                    onAuxClick={(event) => {
                      if (event.button === 1) {
                        event.preventDefault();
                        openTab(group.id);
                      }
                    }}
                  >
                    <Avatars members={group.members} />
                    <div className="grid min-w-0 flex-1 gap-1">
                      <div className="flex min-w-0 items-center gap-1">
                        <ItemTitle className="min-w-0 flex-1" title={group.name}>
                          {group.name}
                        </ItemTitle>
                        {group.pinned && <Pin aria-label="置顶" className="size-3 shrink-0 text-muted-foreground" />}
                        {group.muted && (
                          <BellOff aria-label="已静音" className="size-3 shrink-0 text-muted-foreground" />
                        )}
                        {latest && (
                          <time
                            dateTime={new Date(latest.at).toISOString()}
                            className="shrink-0 text-xs text-muted-foreground"
                          >
                            {clock(latest.at)}
                          </time>
                        )}
                      </div>
                      <div className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                        <span className="min-w-0 flex-1 truncate" title={latest?.text}>
                          {latest
                            ? (personFor(group, latest.from)?.name ?? "系统") +
                              "：" +
                              latest.text.split("\n")[0].replace(/\*\*([^*]+)\*\*/g, "$1")
                            : "暂无消息"}
                        </span>
                        {attention ? (
                          <AlertCircle aria-label="待处理" className="size-3.5 shrink-0 text-primary" />
                        ) : group.paused ? (
                          <span className="shrink-0">已暂停</span>
                        ) : group.activity?.some(({ status }) => status === "执行中") ? (
                          <span className="shrink-0">运行中</span>
                        ) : null}
                        {!!group.unread && (
                          <span
                            aria-label={`${group.unread} 条未读`}
                            className={`rounded-full px-1.5 ${group.muted ? "bg-muted" : "bg-primary text-primary-foreground"}`}
                          >
                            {group.muted ? "•" : group.unread}
                          </span>
                        )}
                      </div>
                    </div>
                  </ItemButton>
                </ContextMenuTrigger>
                <ContextMenuContent>
                  {records.map(({ label, run, disabled, icon: Icon }) => (
                    <ContextMenuItem key={label} disabled={disabled} onSelect={run}>
                      <Icon className="size-4" />
                      {label}
                    </ContextMenuItem>
                  ))}
                </ContextMenuContent>
              </ContextMenu>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton
                    label={`${group.name}的更多操作`}
                    icon={<Ellipsis />}
                    size="icon-sm"
                    className="absolute end-1 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(pointer:coarse)]:opacity-100"
                  />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {records.map(({ label, run, disabled, icon: Icon }) => (
                    <DropdownMenuItem key={label} disabled={disabled} onSelect={run}>
                      <Icon />
                      {label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          );
        })}
        {!match.length && (
          <li className="px-2 py-4 text-sm text-muted-foreground">{query.trim() ? "没有匹配的群聊" : "还没有群聊"}</li>
        )}
      </ul>
    </nav>
  );
}

export function GroupHeading({
  group,
  onBack,
  onSidebar,
  open,
  receive,
  patch,
}: {
  group: Group;
  onBack(): void;
  onSidebar(pane: "search" | "members" | "collaboration", trigger?: HTMLElement): void;
  open?: "search" | "members" | "detail";
  receive(): void;
  patch(update: Partial<Group>): void;
}) {
  const more = useRef<HTMLButtonElement>(null);
  return (
    <header className="flex min-w-0 shrink-0 items-center gap-2 border-b border-border px-3 py-2.5">
      <IconButton
        label="返回群列表"
        icon={<Users />}
        size="icon-sm"
        className="@min-[48rem]/groups:hidden"
        onClick={onBack}
      />
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <h2 className="min-w-0 truncate text-base font-semibold" title={group.name}>
          {group.name}
        </h2>
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0"
          aria-label={`查看 ${group.members.length} 位群成员`}
          aria-expanded={open === "members"}
          onClick={() => onSidebar("members")}
        >
          {group.members.length} 人 <ChevronDown />
        </Button>
        {group.paused && <span className="shrink-0 text-xs text-muted-foreground">已暂停</span>}
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="hidden @min-[36rem]/groups:inline-flex"
        aria-label="查看群成员"
        aria-expanded={open === "members"}
        onClick={() => onSidebar("members")}
      >
        <Avatars members={group.members} stack />
      </Button>
      <IconButton
        label="搜索群消息"
        icon={<Search />}
        size="icon-sm"
        tooltip
        aria-expanded={open === "search"}
        onClick={() => onSidebar("search")}
      />
      <IconButton
        label="群成员"
        icon={<UserRoundPlus />}
        size="icon-sm"
        tooltip
        aria-expanded={open === "members"}
        onClick={() => onSidebar("members")}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton ref={more} label="当前群聊更多操作" icon={<Ellipsis />} size="icon-sm" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => onSidebar("collaboration", more.current ?? undefined)}>
            查看协作
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={receive}>模拟收到新消息</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => patch({ muted: !group.muted })}>
            {group.muted ? "取消静音" : "静音群聊"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
