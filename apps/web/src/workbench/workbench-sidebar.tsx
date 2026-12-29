import { NativeEntryContext } from "./features/native-sessions/entry";
import { useNativeDirectory } from "./features/native-sessions/directory";
import { filterNativeEntries, NativeNavigationRow } from "./features/native-sessions/navigation";
import type { NativeSessionDirectoryEntry } from "@cwb/runtime-core";
import { workbenchName } from "@cwb/desktop-contracts";
import { presentationClasses } from "./components/ui/color-classes";
import { FieldDescription } from "./components/ui/field-description";
import { FormError, StatusDot } from "./components/ui/status";
import { WorkbenchSidebarSurface } from "./components/ui/workbench-frame";
import type { Conversation } from "@cwb/runtime-core";
import { NavigationRow } from "./navigation/row";
import { openQuickNavigation } from "./navigation/quick-navigation";
import { OpenTabMenu } from "./components/open-tab-menu";
import {
  ConversationStatusLabels,
  conversationStatus,
  pendingConversationIds,
  recentConversations,
} from "./navigation/conversation-status";
import { ConversationIntentArchives } from "./features/conversation/intent-status";
import { useId, useState, useContext, useEffect, useSyncExternalStore } from "react";
import { Button } from "./components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./components/ui/dropdown-menu";
import { NavigationFilterSummary } from "./navigation/filter-summary";
import { Ellipsis, Search, Folder, FolderInput, Plus, RefreshCw } from "lucide-react";
import { AgentAvatar } from "./features/agent-profile";
import { engineName } from "./features/engine-label";
import { NavigationFilterBar } from "./navigation/filter-bar";
import { useWorkbenchClients } from "./clients-context";
import { IconButton } from "./components/ui/icon-button";
import { ItemMedia } from "./components/ui/item";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs";
import { deriveNavigationLists } from "./navigation/filters";
import { useNavigationFilters } from "./navigation/use-filters";
import type { WorkbenchShell } from "./use-workbench-shell";

const sections = [
  ["projects", "项目"],
  ["conversations", "对话"],
  ["agents", "Agent"],
  ["native", "原生"],
] as const;

export function WorkbenchSidebar({ shell }: { shell: WorkbenchShell }) {
  const {
    projectState,
    sidebarCollapsed,
    setProjectDraftKey,
    route,
    navigate,
    mode,
    selectedConversation,
    selectedAgent,
    selectedProject,
    agent,
    project,
    navigationSourceProjects,
    openConversation,
    beginConversation,
    beginProjectConversation,
    desktop,
    snapshot,
    ready,
  } = shell;
  const nativeEntry = useContext(NativeEntryContext);
  const pendingIds = pendingConversationIds(snapshot?.pending ?? [], snapshot?.executions ?? []);
  const { projectClient, browserClient, devicesClient } = useWorkbenchClients();
  const { hosts, states, workspaces } = useSyncExternalStore(devicesClient.subscribe, devicesClient.getSnapshot);
  const prefix = useId();
  const nativeEntries = useNativeDirectory(devicesClient.bridge, ready, desktop.instanceId);
  const [view, setView] = useState<(typeof sections)[number][0]>();
  useEffect(() => {
    if (nativeEntry?.entry) setView("native");
  }, [nativeEntry?.entry]);
  const section = view ?? (snapshot?.conversations.some((item) => !item.purpose) ? "conversations" : "projects");
  const projectFilters = useNavigationFilters(JSON.stringify([desktop.instanceId, "projects"]));
  const conversationFilters = useNavigationFilters(JSON.stringify([desktop.instanceId, "conversations"]));
  const agentFilters = useNavigationFilters(JSON.stringify([desktop.instanceId, "agents"]));
  const nativeFilters = useNavigationFilters(JSON.stringify([desktop.instanceId, "native"]));
  const { filters, updateFilters, resetFilters } =
    section === "projects"
      ? projectFilters
      : section === "agents"
        ? agentFilters
        : section === "native"
          ? nativeFilters
          : conversationFilters;
  const [nativeDevices, setNativeDevices] = useState<string[]>([]);
  const [nativeEngines, setNativeEngines] = useState<string[]>([]);
  const [nativeProjects, setNativeProjects] = useState<string[]>([]);
  const [archivedNative, setArchivedNative] = useState(false);
  const [remoteNative, setRemoteNative] = useState<
    Record<
      string,
      {
        entries: readonly NativeSessionDirectoryEntry[];
        instanceId?: string;
        connected: boolean;
        archived: boolean;
      }
    >
  >({});
  const archivedEntries = useNativeDirectory(
    devicesClient.bridge,
    ready && section === "native" && archivedNative,
    desktop.instanceId,
    undefined,
    true,
  );
  useEffect(() => {
    if (!ready || section !== "native") return;
    let current = true;
    void devicesClient
      .inventory()
      .then(() => {
        if (current)
          for (const host of devicesClient.getSnapshot().hosts)
            if (!devicesClient.getSnapshot().states[host.id])
              void devicesClient.inspect(host.id, { stateOnly: true }).catch(() => {});
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [devicesClient, ready, section]);
  const nativeRows = filterNativeEntries(nativeEntries, filters);
  const isCurrentNative = (entry: NativeSessionDirectoryEntry) =>
    route.kind === "native-conversation" &&
    !route.hostId &&
    route.associationId === entry.id &&
    route.nativeDeviceId === entry.deviceId;
  const openNative = (entry: NativeSessionDirectoryEntry) =>
    navigate({
      kind: "native-conversation",
      associationId: entry.id,
      nativeDeviceId: entry.deviceId,
      ...(entry.projectId ? { projectId: entry.projectId } : {}),
    });
  const nativeForProject = (projectId: string | null) => nativeRows.filter((entry) => entry.projectId === projectId);
  const nativeRow = (entry: NativeSessionDirectoryEntry) => (
    <NativeNavigationRow key={entry.id} entry={entry} onOpen={openNative} selected={isCurrentNative(entry)} />
  );
  const {
    search,
    projects: navigationProjects,
    projectGroups: navigationProjectGroups,
    conversations,
    availability: navigationAvailability,
  } = deriveNavigationLists(
    { snapshot, projects: navigationSourceProjects, connected: ready, loading: desktop.status === "starting" },
    filters,
  );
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
  const conversationFiltered = !!search || filters.agentIds.length > 0 || filters.projectIds.length > 0;
  const ordinary = recentConversations((snapshot?.conversations ?? []).filter((value) => !value.purpose));
  const unassigned: Conversation[] = [];
  const byAgent = new Map<string, Conversation[]>();
  for (const value of ordinary) {
    if (!value.projectId) unassigned.push(value);
  }
  for (const value of section === "agents" ? conversations : ordinary) {
    const group = byAgent.get(value.agentId) ?? [];
    group.push(value);
    byAgent.set(value.agentId, group);
  }
  const owners = new Map(snapshot?.agents.map((value) => [value.id, value]));
  const orderedAgents = [...byAgent.keys()]
    .flatMap((id) => {
      const owner = owners.get(id);
      return owner ? [owner] : [];
    })
    .concat(conversationFiltered ? [] : (snapshot?.agents ?? []).filter((value) => !byAgent.has(value.id)));
  const projectsById = new Map(navigationSourceProjects.map((value) => [value.id, value]));
  const rowsVisible = shell.workspaceMode && !sidebarCollapsed;
  const conversationRow = (value: Conversation, view: string) => {
    const description = `${prefix}-${view}-conversation-${value.id}`;
    const owner = owners.get(value.agentId);
    return (
      <OpenTabMenu key={value.id} open={() => openConversation(value)}>
        <NavigationRow
          aria-label={value.title ?? "会话"}
          aria-describedby={description}
          aria-current={selectedConversation === value.id && mode === "conversation" ? "page" : undefined}
          data-navigation-row="conversation"
          icon={<AgentAvatar size="small" agent={owner ?? { name: value.agentId }} />}
          primary={value.title ?? "会话"}
          descriptionId={description}
          secondary={`${owner?.name ?? value.agentId} · ${value.projectId ? (projectsById.get(value.projectId)?.name ?? "项目未读取") : "无项目"}`}
          badges={<ConversationStatusLabels {...conversationStatus(value, pendingIds)} />}
          onClick={() => openConversation(value)}
        />
      </OpenTabMenu>
    );
  };
  function renderProjects() {
    return (
      <>
        <div>
          {navigationProjectGroups.map((group) => (
            <section key={group.key}>
              <h3 className={`my-2 truncate ${presentationClasses.mutedCaption}`} title={group.name ?? "无分组标签"}>
                {group.name === undefined ? "无分组标签" : `分组：${group.name}`}
              </h3>
              <ul className="m-0 list-none p-0">
                {group.projects.map((value) => (
                  <li key={value.id} className="group grid min-w-0 grid-cols-[minmax(0,1fr)_var(--brand-mark-size)]">
                    <OpenTabMenu
                      open={() => navigate({ kind: "project", projectId: value.id, agentId: selectedAgent })}
                    >
                      <NavigationRow
                        data-navigation-row="project"
                        aria-label={value.name + (value.archived ? " · 已归档" : "")}
                        aria-current={selectedProject === value.id ? "page" : undefined}
                        icon={
                          <ItemMedia>
                            <Folder aria-hidden />
                          </ItemMedia>
                        }
                        primary={value.name}
                        secondary={value.archived ? `已归档 · ${value.cwd}` : value.cwd}
                        onClick={() => navigate({ kind: "project", projectId: value.id, agentId: selectedAgent })}
                      />
                    </OpenTabMenu>
                    <div className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 has-[[data-state=open]]:opacity-100 [@media(hover:none)]:opacity-100">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button type="button" variant="ghost" size="icon-sm" aria-label={`${value.name}更多操作`}>
                            <Ellipsis aria-hidden />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            disabled={!ready || value.archived}
                            onSelect={() => beginProjectConversation(value)}
                          >
                            新建会话
                          </DropdownMenuItem>
                          {["项目设置", "重命名"].map((label) => (
                            <DropdownMenuItem
                              key={label}
                              disabled={!ready}
                              onSelect={() => {
                                setProjectDraftKey(projectClient.editDraft(value));
                                navigate({
                                  kind: "project-editor",
                                  projectId: value.id,
                                  agentId: selectedAgent,
                                });
                              }}
                            >
                              {label}
                            </DropdownMenuItem>
                          ))}
                          <DropdownMenuItem
                            disabled={
                              !ready ||
                              projectState.drafts.get(`archive:${value.id}`)?.busy ||
                              !!projectState.drafts.get(`archive:${value.id}`)?.pending
                            }
                            onSelect={() => {
                              navigate({ kind: "project", projectId: value.id, agentId: selectedAgent });
                              void projectClient.archive(value);
                            }}
                          >
                            {value.archived ? "恢复项目" : "归档"}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                    {rowsVisible && nativeForProject(value.id).length > 0 && (
                      <div className="col-span-full pl-2">{nativeForProject(value.id).map(nativeRow)}</div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        {projectState.loading && <FieldDescription className="mx-3 my-2">正在读取项目…</FieldDescription>}
        {projectState.error && <FormError>{projectState.error}</FormError>}
        {!navigationProjects.length && !projectState.loading && !projectState.error && (
          <FieldDescription className="mx-3 my-2">
            {!snapshot
              ? "尚未读取项目"
              : search || filters.projectGroups.length > 0 || filters.projectStatuses.join(",") !== "active"
                ? "没有匹配的项目"
                : "暂无未归档项目"}
          </FieldDescription>
        )}
        <div className="relative">
          <details open>
            <summary className={`cursor-pointer pr-10 py-2 ${presentationClasses.sectionLabel}`}>未指定项目</summary>
            {rowsVisible && unassigned.map((value) => conversationRow(value, "unassigned"))}
            {rowsVisible && nativeForProject(null).map(nativeRow)}
            {!unassigned.length && !nativeForProject(null).length && (
              <FieldDescription className="mx-3 my-2">还没有未指定项目的会话</FieldDescription>
            )}
          </details>
          <div className="absolute right-0 top-0">
            <IconButton
              label="新建普通会话"
              tooltip
              icon={<Plus aria-hidden />}
              disabled={!ready}
              onClick={() => (agent ? beginConversation(false) : navigate({ kind: "welcome" }))}
            />
          </div>
        </div>
      </>
    );
  }
  function renderAgents() {
    return (
      <>
        {orderedAgents.length ? (
          <div className="flex flex-col gap-3">
            {orderedAgents.map((value) => (
              <section key={value.id} className="pb-2" aria-label={value.name ?? value.id}>
                <NavigationRow
                  aria-pressed={selectedAgent === value.id}
                  data-navigation-row="agent"
                  data-selected={selectedAgent === value.id && !selectedConversation ? true : undefined}
                  icon={<AgentAvatar size="small" agent={value} />}
                  primary={value.name ?? value.id}
                  secondary={engineName(value.engine)}
                  onClick={() => {
                    const preserve = [
                      "groups",
                      "devices",
                      "resources",
                      "knowledge",
                      "cron",
                      "engine-configurations",
                      "preferences",
                    ].includes(route.kind);
                    navigate(
                      preserve && route.kind !== "conversation" && route.kind !== "directory-conversation"
                        ? { ...route, agentId: value.id }
                        : selectedProject
                          ? { kind: "project", projectId: selectedProject, agentId: value.id }
                          : { kind: "welcome", agentId: value.id },
                    );
                  }}
                />
                <div className="pl-2">
                  {rowsVisible &&
                    section === "agents" &&
                    byAgent.get(value.id)?.map((conversation) => conversationRow(conversation, "agent"))}
                  {!byAgent.has(value.id) && <FieldDescription className="mx-3 my-2">还没有会话</FieldDescription>}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <FieldDescription className="mx-3 my-2">
            {snapshot ? (conversationFiltered ? "没有匹配的 Agent" : "还没有 Agent") : "尚未读取 Agent"}
          </FieldDescription>
        )}
      </>
    );
  }
  function renderConversations() {
    const activity = new Map<string, number>();
    for (const execution of snapshot?.executions ?? []) {
      const time = Date.parse(execution.attemptStartedAt ?? "");
      if (Number.isFinite(time))
        activity.set(execution.conversationId, Math.max(time, activity.get(execution.conversationId) ?? -1));
    }
    const recent = [...nativeRows].sort((left, right) => (right.updatedAt ?? -1) - (left.updatedAt ?? -1));
    let nativeIndex = 0;
    const merged = conversations.flatMap((value) => {
      const start = nativeIndex;
      while (nativeIndex < recent.length && (recent[nativeIndex]!.updatedAt ?? -1) > (activity.get(value.id) ?? -1))
        nativeIndex++;
      return [...recent.slice(start, nativeIndex).map(nativeRow), conversationRow(value, "recent")];
    });
    merged.push(...recent.slice(nativeIndex).map(nativeRow));
    return (
      <>
        {navigationAvailability !== "ready" && (
          <FieldDescription className="mx-3 my-2">
            {navigationAvailability === "offline"
              ? snapshot
                ? "离线：显示已读取的会话"
                : "设备未连接，尚未读取会话"
              : "正在读取会话…"}
          </FieldDescription>
        )}
        {rowsVisible && merged}
        {!conversations.length && !nativeRows.length && navigationAvailability === "ready" && (
          <FieldDescription className="mx-3 my-2">
            {conversationFiltered ? "没有匹配的会话" : "还没有普通会话"}
          </FieldDescription>
        )}
        {shell.conversation && !conversations.some((value) => value.id === selectedConversation) && (
          <FieldDescription role="status" className="mx-3 my-2">
            当前会话已被列表筛选隐藏，仍保持打开。
          </FieldDescription>
        )}
      </>
    );
  }
  const nativeProjectKey = (hostId: string | undefined, projectId: string | null) =>
    JSON.stringify([hostId, projectId]);
  const nativeDimensions = [
    {
      label: "原生会话设备",
      shortLabel: "设备",
      selected: nativeDevices,
      onChange: setNativeDevices,
      options: [
        { value: "primary", label: "主 Server" },
        ...hosts.map((host) => ({ value: host.id, label: host.name })),
      ],
    },
    {
      label: "原生会话引擎",
      shortLabel: "引擎",
      selected: nativeEngines,
      onChange: setNativeEngines,
      options: [
        { value: "codex", label: "Codex" },
        { value: "claude", label: "Claude" },
      ],
    },
    {
      label: "原生会话项目",
      shortLabel: "项目",
      selected: nativeProjects,
      onChange: setNativeProjects,
      options: [
        { value: nativeProjectKey(undefined, null), label: "主 Server · 无项目" },
        ...navigationSourceProjects.map((project) => ({
          value: nativeProjectKey(undefined, project.id),
          label: `主 Server · ${project.name}`,
        })),
        ...hosts.flatMap((host) => [
          { value: nativeProjectKey(host.id, null), label: `${host.name} · 无项目` },
          ...(workspaces[host.id]?.snapshot.projects ?? []).map((project) => ({
            value: nativeProjectKey(host.id, project.id),
            label: `${host.name} · ${project.name}`,
          })),
        ]),
      ],
    },
    {
      label: "原生会话归档",
      shortLabel: archivedNative ? "已归档" : "未归档",
      single: true,
      hideCount: true,
      selected: [archivedNative ? "archived" : "active"],
      onChange: ([value]: string[]) => setArchivedNative(value === "archived"),
      options: [
        { value: "active", label: "未归档" },
        { value: "archived", label: "已归档" },
      ],
    },
  ];
  const resetNativeFilters = () => {
    resetFilters();
    setNativeDevices([]);
    setNativeEngines([]);
    setNativeProjects([]);
    setArchivedNative(false);
  };
  const nativeDirectoryRows = [
    ...(!nativeDevices.length || nativeDevices.includes("primary")
      ? [
          {
            name: "主 Server",
            rows: archivedNative ? archivedEntries : nativeEntries,
            hostId: undefined,
            instanceId: undefined,
            offline: !ready,
          },
        ]
      : []),
    ...hosts.flatMap((host) => {
      const observed = remoteNative[host.id];
      const connection = states[host.id];
      if (
        !observed ||
        observed.archived !== archivedNative ||
        (connection?.phase === "connected" && observed.instanceId !== connection.runtime?.instanceId) ||
        (nativeDevices.length && !nativeDevices.includes(host.id))
      )
        return [];
      return [
        {
          name: host.name,
          rows: observed.entries,
          hostId: host.id,
          instanceId: observed.instanceId,
          offline: !observed.connected,
        },
      ];
    }),
  ]
    .flatMap(({ name, rows, ...location }) =>
      filterNativeEntries(rows, filters)
        .filter(
          (entry) =>
            (!nativeEngines.length || nativeEngines.includes(entry.engine)) &&
            (!nativeProjects.length || nativeProjects.includes(nativeProjectKey(location.hostId, entry.projectId))),
        )
        .map((entry) => ({ entry, name, location })),
    )
    .sort((left, right) => (right.entry.updatedAt ?? -1) - (left.entry.updatedAt ?? -1));
  function renderNative() {
    return (
      <>
        {hosts.map((host) => (
          <NativeDirectoryObserver
            key={host.id}
            bridge={devicesClient.bridge}
            hostId={host.id}
            instanceId={states[host.id]?.runtime?.instanceId}
            connected={states[host.id]?.phase === "connected"}
            archived={archivedNative}
            update={setRemoteNative}
          />
        ))}
        {nativeDirectoryRows.length ? (
          nativeDirectoryRows.map(({ entry, name, location }) => (
            <NativeNavigationRow
              key={JSON.stringify([location.hostId, entry.deviceId, entry.environmentId, entry.id])}
              entry={entry}
              sourceLabel={name}
              offline={location.offline}
              disabled={!!location.hostId && !location.instanceId}
              selected={
                route.kind === "native-conversation" &&
                route.hostId === location.hostId &&
                route.nativeDeviceId === entry.deviceId &&
                route.associationId === entry.id
              }
              onOpen={() => {
                if (location.hostId && !location.instanceId) return;
                navigate({
                  kind: "native-conversation",
                  associationId: entry.id,
                  nativeDeviceId: entry.deviceId,
                  hostId: location.hostId,
                  remoteInstanceId: location.instanceId,
                  projectId: entry.projectId ?? undefined,
                });
              }}
            />
          ))
        ) : (
          <FieldDescription className="mx-3 my-2">
            {ready ? "没有符合条件的原生会话" : "正在读取原生会话…"}
          </FieldDescription>
        )}
      </>
    );
  }
  const renderResults = {
    projects: renderProjects,
    agents: renderAgents,
    conversations: renderConversations,
    native: renderNative,
  }[section];
  const count = {
    projects: navigationProjects.length,
    agents: orderedAgents.length,
    conversations: conversations.length + nativeRows.length,
    native: nativeDirectoryRows.length,
  }[section];
  const createLabel = { projects: "新建项目", agents: "新建 Agent", conversations: "新建会话", native: "新建原生会话" }[
    section
  ];
  function create() {
    if (section === "projects") {
      setProjectDraftKey(projectClient.createDraft());
      navigate({ kind: "project-editor", agentId: selectedAgent });
    } else if (section === "agents") shell.beginAgentSetup();
    else if (section === "native") nativeEntry?.launch({ kind: "start", project });
    else if (!agent && !project) navigate({ kind: "welcome" });
    else beginConversation(!!project);
  }
  const scopeLabel = desktop.ownership === "attached" ? "主 Server" : "本机";
  return (
    <WorkbenchSidebarSurface
      id="workbench-navigation"
      hidden={sidebarCollapsed || !shell.workspaceMode || (!!nativeEntry?.entry && nativeEntry.showPreviewOnly)}
    >
      <header className="flex min-h-12 shrink-0 items-center px-3 py-2">
        <strong>{workbenchName}</strong>
      </header>
      {nativeEntry?.entry?.kind === "import" && !sidebarCollapsed ? (
        <div className="min-h-0 flex-1 overflow-auto" ref={nativeEntry.attachSidebar} />
      ) : (
        <Tabs value={section} onValueChange={(value) => setView(value as typeof section)} asChild>
          <div className="flex min-h-44 flex-1 flex-col">
            <div className="grid shrink-0 gap-1.5 px-2.5 pb-2 @container">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full min-w-0 justify-start"
                aria-label="搜索工作区"
                aria-keyshortcuts="Control+K Meta+K"
                onClick={openQuickNavigation}
              >
                <Search aria-hidden />
                <span className="min-w-0 truncate">搜索工作区</span>
                <kbd className={`ml-auto shrink-0 @max-navigation-compact:hidden ${presentationClasses.caption}`}>
                  {/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl+K"}
                </kbd>
              </Button>
            </div>
            <TabsList aria-label="会话导航分类" className="mx-2 shrink-0">
              {sections.map(([target, label]) => (
                <TabsTrigger
                  key={target}
                  value={target}
                  className="min-w-0 flex-1"
                  onMouseDown={(event) => {
                    if (event.button === 0 && !event.ctrlKey) setView(target);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === " " || event.key === "Enter") setView(target);
                  }}
                >
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
            {sections.map(([target, label]) => (
              <TabsContent key={target} value={target} className="flex flex-1 flex-col data-[state=inactive]:hidden">
                {section === target && (
                  <>
                    <div className="flex min-h-[var(--control-compact-size)] min-w-0 flex-col px-2">
                      <NavigationFilterBar
                        triggerId={`${prefix}-navigation-filter`}
                        compact
                        key={JSON.stringify([desktop.instanceId, section])}
                        active={shell.workspaceMode && !sidebarCollapsed}
                        scope={section === "projects" ? "projects" : "conversations"}
                        filters={filters}
                        updateFilters={updateFilters}
                        resetFilters={section === "native" ? resetNativeFilters : resetFilters}
                        customDimensions={section === "native" ? nativeDimensions : undefined}
                        customFiltered={
                          section === "native" &&
                          !!(nativeDevices.length || nativeEngines.length || nativeProjects.length || archivedNative)
                        }
                        agents={snapshot?.agents ?? []}
                        projects={navigationSourceProjects}
                        preparePresentation={() => browserClient.coverPresentation()}
                        projectDevice={
                          section === "projects"
                            ? {
                                label: "项目设备",
                                shortLabel: "设备",
                                single: true,
                                hideCount: true,
                                selected: [""],
                                options: [
                                  { value: "", label: scopeLabel },
                                  ...hosts.map((host) => ({
                                    value: host.id,
                                    label: host.apiOrigin ? `${host.name} · ${host.apiOrigin}` : host.name,
                                  })),
                                ],
                                onChange: ([id]) => {
                                  const host = hosts.find((value) => value.id === id);
                                  if (host) navigate({ kind: "devices", hostId: host.id, remoteView: "projects" });
                                },
                              }
                            : undefined
                        }
                        renderHeader={(trigger) => (
                          <div className="flex shrink-0 items-center justify-between gap-1">
                            <h2 className={`min-w-0 truncate ${presentationClasses.sectionLabel}`}>
                              {label} <span className={presentationClasses.mutedText}>({count})</span>
                            </h2>
                            <div className="flex shrink-0 items-center">
                              {section === "projects" && (
                                <IconButton
                                  label="刷新项目"
                                  tooltip
                                  icon={<RefreshCw aria-hidden />}
                                  disabled={!ready || projectState.loading}
                                  onClick={() => void Promise.all([projectClient.refresh(), shell.refresh()])}
                                />
                              )}
                              {trigger}
                              {section === "native" && (
                                <IconButton
                                  label="导入原生会话"
                                  tooltip
                                  icon={<FolderInput aria-hidden />}
                                  disabled={!ready}
                                  onClick={() => nativeEntry?.launch({ kind: "import", project })}
                                />
                              )}
                              {
                                <IconButton
                                  label={createLabel}
                                  tooltip
                                  icon={<Plus aria-hidden />}
                                  disabled={!ready}
                                  onClick={create}
                                />
                              }
                            </div>
                          </div>
                        )}
                        collapsedContent={
                          <NavigationFilterSummary
                            triggerId={`${prefix}-navigation-filter`}
                            filters={filters}
                            updateFilters={updateFilters}
                            resetFilters={resetFilters}
                            agents={snapshot?.agents ?? []}
                            projects={navigationSourceProjects}
                            compact
                            scopeLabel={scopeLabel}
                            scope={section === "projects" ? "projects" : "conversations"}
                          />
                        }
                      />
                    </div>
                    <nav aria-label={label} className="min-h-16 flex-1 overflow-y-auto overscroll-contain px-2">
                      {renderResults()}
                    </nav>
                  </>
                )}
              </TabsContent>
            ))}
          </div>
        </Tabs>
      )}
      <ConversationIntentArchives />
      <footer className={`shrink-0 px-3 py-3 ${presentationClasses.dividerTop}`}>
        <FieldDescription role="status" className="flex items-center gap-2">
          <StatusDot connected={ready} />
          {status}
        </FieldDescription>
      </footer>
    </WorkbenchSidebarSurface>
  );
}

type ObservedNativeDirectory = {
  entries: readonly NativeSessionDirectoryEntry[];
  instanceId?: string;
  connected: boolean;
  archived: boolean;
};
function NativeDirectoryObserver({
  bridge,
  hostId,
  instanceId,
  connected,
  archived,
  update,
}: {
  bridge: Parameters<typeof useNativeDirectory>[0];
  hostId: string;
  instanceId?: string;
  connected: boolean;
  archived: boolean;
  update: import("react").Dispatch<import("react").SetStateAction<Record<string, ObservedNativeDirectory>>>;
}) {
  const entries = useNativeDirectory(bridge, true, instanceId, hostId, archived, connected);
  useEffect(() => {
    update((previous) => ({ ...previous, [hostId]: { entries, instanceId, connected, archived } }));
  }, [archived, connected, entries, hostId, instanceId, update]);
  return null;
}
