import { useRef, type ComponentPropsWithoutRef, type ReactNode, type Ref } from "react";
import {
  BellOff,
  BellRing,
  ChevronDown,
  ChevronLeft,
  Ellipsis,
  Search,
  Settings2,
  Activity,
  Users,
} from "lucide-react";
import type { Agent, Group } from "@cwb/runtime-core";
import { PanelHeader } from "../components/ui/panel";
import { Button } from "../components/ui/button";
import { IconButton } from "../components/ui/icon-button";
import { Badge } from "../components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { AgentAvatar } from "./agent-profile";
import type { GroupDetailTab } from "./group-detail-tabs";

export type GroupPane = GroupDetailTab | "search" | "message" | "execution";

export function GroupHeading({
  group,
  avatar,
  members,
  pane,
  titleId,
  panelId,
  memberButton,
  memberCount,
  onOpen,
  onBack,
  muted,
  onMute,
}: {
  group: Pick<Group, "name" | "paused">;
  avatar?: string;
  members: readonly (Pick<Agent, "name" | "avatar"> & { id: string })[];
  pane?: GroupPane;
  titleId: string;
  panelId: string;
  memberButton: Ref<HTMLButtonElement>;
  memberCount: Ref<HTMLButtonElement>;
  onOpen(pane: GroupPane, trigger: HTMLElement): void;
  onBack?: () => void;
  muted?: boolean;
  onMute?: () => void;
}) {
  const more = useRef<HTMLButtonElement>(null);
  const openFromMenu = (pane: GroupPane) => {
    if (more.current) onOpen(pane, more.current);
  };
  return (
    <div className="@container/group-heading min-w-0">
      <PanelHeader
        actions={
          <div className="flex min-w-0 items-center gap-1">
            {!!members.length && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={`查看全部 ${members.length} 位群成员`}
                aria-controls={panelId}
                aria-expanded={pane === "members"}
                className="hidden @min-lg/group-heading:inline-flex"
                onClick={(event) => onOpen("members", event.currentTarget)}
              >
                <span className="flex -space-x-2" aria-hidden="true">
                  {members.slice(0, 4).map((member) => (
                    <AgentAvatar key={member.id} agent={member} size="small" />
                  ))}
                </span>
                {members.length > 4 && <span aria-hidden="true">+{members.length - 4}</span>}
              </Button>
            )}
            <IconButton
              label="搜索群消息"
              icon={<Search />}
              size="icon-sm"
              tooltip
              aria-controls={panelId}
              aria-expanded={pane === "search"}
              onClick={(event) => onOpen("search", event.currentTarget)}
            />
            <IconButton
              ref={memberButton}
              label="群成员与设置"
              icon={<Users />}
              size="icon-sm"
              tooltip
              aria-controls={panelId}
              aria-expanded={pane === "members"}
              className="hidden @min-sm/group-heading:inline-flex"
              onClick={(event) => onOpen("members", event.currentTarget)}
            />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton ref={more} label="当前群聊更多操作" icon={<Ellipsis />} size="icon-sm" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => openFromMenu("collaboration")}>
                  <Activity />
                  查看协作
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openFromMenu("settings")}>
                  <Settings2 />
                  群设置
                </DropdownMenuItem>
                {onMute && (
                  <DropdownMenuItem onSelect={onMute}>
                    {muted ? <BellRing /> : <BellOff />}
                    {muted ? "取消免打扰" : "免打扰"}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        }
      >
        <div className="flex min-w-0 items-center gap-1">
          {onBack && (
            <IconButton
              label="返回群列表"
              icon={<ChevronLeft />}
              size="icon-sm"
              tooltip
              className="@min-management-narrow/management:hidden"
              onClick={onBack}
            />
          )}
          {avatar && (
            <div className="hidden @min-xs/group-heading:block">
              <AgentAvatar agent={{ name: group.name, avatar }} size="small" />
            </div>
          )}
          <h2 id={titleId} className="min-w-0 truncate" title={group.name}>
            {group.name}
          </h2>
          <Button
            ref={memberCount}
            type="button"
            size="sm"
            variant="ghost"
            aria-label={`查看 ${members.length} 位群成员`}
            aria-controls={panelId}
            aria-expanded={pane === "members"}
            onClick={(event) => onOpen("members", event.currentTarget)}
          >
            {members.length} 人 <ChevronDown />
          </Button>
          {group.paused && (
            <Badge variant="outline" className="shrink-0 whitespace-nowrap">
              已暂停
            </Badge>
          )}
        </div>
      </PanelHeader>
    </div>
  );
}

export function GroupThreadLayout({
  heading,
  detailOpen,
  children,
  onKeyDown,
}: Pick<ComponentPropsWithoutRef<"div">, "children" | "onKeyDown"> & {
  heading: ReactNode;
  detailOpen: boolean;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-col" onKeyDown={onKeyDown}>
      {heading}
      <div
        className={`relative grid min-h-0 min-w-0 flex-1 grid-cols-1 ${detailOpen ? "@min-detail-workspace/management:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]" : ""}`}
      >
        {children}
      </div>
    </div>
  );
}
