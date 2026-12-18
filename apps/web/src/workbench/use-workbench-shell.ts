import { errorMessage } from "./client";
import { useConfirmedQuickStarts } from "./features/quick-conversation/confirmed-snapshot";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { Conversation } from "@cwb/runtime-core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useWorkbenchClients } from "./clients-context";
import type { AgentDetailLeave } from "./features/agent-detail-leave";
import type { BindingDrafts } from "./features/engine-binding";
import { isWorkspaceRoute } from "./navigation/workspace-mode";
import { resolveRoute } from "./navigation/resolve";
import type { PlainKind, WorkbenchRoute } from "./navigation/routes";
import { useNavigation } from "./navigation/use-navigation";
import { useAgentBinding, useWorkbenchSession } from "./use-workbench-session";
import { deriveNavigationLists } from "./navigation/filters";
import { useNavigationFilters } from "./navigation/use-filters";
import { applyWorkbenchTheme, readWorkbenchTheme, systemPrefersDark } from "./components/design-provider";

export function useWorkbenchShell(bridge: DesktopBridge, clientKind: "electron" | "dashboard") {
  const {
    chromeClient,
    agentSetupClient,
    quickClient,
    preferencesClient,
    projectClient,
    groupsClient,
    browserClient,
    devicesClient,
  } = useWorkbenchClients();
  const session = useWorkbenchSession(bridge);
  const { desktop, snapshot: observedSnapshot, ready } = session;
  const [agentSetupFromSettings, setAgentSetupFromSettings] = useState(false);
  const beginAgentSetup = (fromSettings = false) => {
    setAgentSetupFromSettings(fromSettings);
    agentSetupClient.newDraft();
    page("create-agent");
  };
  const quickState = useSyncExternalStore(quickClient.subscribe, quickClient.getState);
  const snapshot = useConfirmedQuickStarts(observedSnapshot, quickClient, quickState.confirmed);
  const preferencesState = useSyncExternalStore(preferencesClient.subscribe, preferencesClient.getState);
  const projectState = useSyncExternalStore(projectClient.subscribe, projectClient.getState);
  const [workspaceOpen, setWorkspaceOpen] = useState(true);
  const navigationScope = JSON.stringify(["primary", desktop.instanceId ?? "pending"]);
  const {
    filters: navigationFilters,
    updateFilters: updateNavigationFilters,
    resetFilters: resetNavigationFilters,
  } = useNavigationFilters(navigationScope);
  const navigationSearch = navigationFilters.search;
  const setNavigationSearch = (search: string) => updateNavigationFilters({ search });
  const chromeState = useSyncExternalStore(chromeClient.subscribe, chromeClient.getSnapshot);
  const sidebarCollapsed = chromeState.display.effective.sidebarCollapsed;
  const setSidebarCollapsed = (value: boolean) => {
    void chromeClient.set({ sidebarCollapsed: value });
  };
  const [projectDraftKey, setProjectDraftKey] = useState<string>();

  const groupsState = useSyncExternalStore(groupsClient.subscribe, groupsClient.getSnapshot);
  const bindingDrafts = useRef<BindingDrafts>(new Map());
  const agentDetailLeave = useRef<AgentDetailLeave | undefined>(undefined);
  const [quitting, setQuitting] = useState(false);
  const { route, navigate, navigationError, setNavigationError, capture } = useNavigation({
    allow: (target) => agentDetailLeave.current?.(target.kind === "resources" ? "local-resources" : undefined) ?? true,
    hasPanel: () => browserClient.hasPanel,
    leave: () => browserClient.leave(),
    ready: desktop.status === "ready" && !!snapshot,
    readyVersion: snapshot,
    resolve: async (target) =>
      resolveRoute(target, {
        bridge,
        snapshot,
        clientKind,
        hasDirectoryDraft: (id) => !!quickClient.getState().drafts.get(id)?.sourceConversationId,
      }),
    collapse: (target) => {
      if (
        isWorkspaceRoute(target) &&
        (chromeClient.getSnapshot().display.effective.workspaceHidden ||
          window.matchMedia?.("(max-width: 760px)").matches)
      )
        setSidebarCollapsed(true);
    },
  });
  const currentNavigation = capture();
  const requestQuit = () => {
    if (quitting || agentDetailLeave.current?.("exit") === false) return;
    setQuitting(true);
    void bridge
      .requestQuit()
      .catch((failure) => setNavigationError(errorMessage(failure, "退出未确认，请重试。")))
      .finally(() => setQuitting(false));
  };
  const mode = route.kind;
  const primaryPreferences = preferencesState.instanceId === desktop.instanceId ? preferencesState.value : undefined;
  const defaultAgent = snapshot?.agents.find(
    (value) => value.id === primaryPreferences?.defaultAgentId && !value.archived,
  );
  const firstAvailableAgent = snapshot?.agents.find((value) => !value.archived);
  const previousHome = useRef<{ instanceId?: string; agentId: string }>(undefined);
  const workspaceMode = isWorkspaceRoute(route) && route.kind !== "agent-configuration";
  const blockedWorkspaceRoute = useRef<WorkbenchRoute | undefined>(undefined);
  const workspaceMemory = useRef<{ instanceId?: string; route: WorkbenchRoute }>({ route: { kind: "welcome" } });
  if (workspaceMemory.current.instanceId !== desktop.instanceId) {
    blockedWorkspaceRoute.current = route;
    workspaceMemory.current = { instanceId: desktop.instanceId, route: { kind: "welcome" } };
  }
  // Record only committed workspace routes for the current primary source.
  useEffect(() => {
    if (workspaceMode && route.kind !== "create-agent" && route !== blockedWorkspaceRoute.current)
      workspaceMemory.current = { instanceId: desktop.instanceId, route };
  }, [workspaceMode, route, desktop.instanceId]);
  useLayoutEffect(
    () => chromeClient.setSidebarVisible(workspaceMode),
    [chromeClient, workspaceMode, desktop.instanceId],
  );
  const restoreWorkspace = () => navigate(workspaceMemory.current.route);
  const selectedConversation = route.kind === "conversation" ? route.conversationId : undefined;
  const conversation = snapshot?.conversations.find((value) => !value.purpose && value.id === selectedConversation);
  const directoryDraft = route.kind === "directory-conversation" ? quickState.drafts.get(route.draftId) : undefined;
  const selectedAgent =
    conversation?.agentId ??
    directoryDraft?.agentId ??
    ("agentId" in route ? route.agentId : undefined) ??
    defaultAgent?.id ??
    snapshot?.agents[0]?.id;
  const { agentBinding, configurationChanged } = useAgentBinding(
    bridge,
    ready,
    snapshot?.agents.find(({ id }) => id === selectedAgent)?.id,
  );
  const selectedProject =
    conversation?.projectId ?? directoryDraft?.projectId ?? ("projectId" in route ? route.projectId : undefined);
  const selectedGroup = route.kind === "groups" ? route.groupId : undefined;
  const browserAgent = route.kind === "browser" ? route.browserAgentId : undefined;
  const context = { agentId: selectedAgent, projectId: selectedProject };
  const rememberedRoutes = useRef(new Map<WorkbenchRoute["kind"], WorkbenchRoute>());
  useEffect(() => {
    rememberedRoutes.current.set(route.kind, route);
  }, [route]);
  const [agentSettingsVisit, setAgentSettingsVisit] = useState(0);
  const [remoteDocumentVisit, setRemoteDocumentVisit] = useState(0);
  const openKnowledgeDocument = async (target: WorkbenchRoute) => {
    const accepted = await navigate(target);
    if (accepted && target.kind === "devices" && target.remoteDocumentId) setRemoteDocumentVisit((value) => value + 1);
    return accepted;
  };
  const openAgentSettingsDevice = (hostId?: string, expectedInstanceId?: string) => {
    if (!hostId) return navigate({ kind: "agent-settings", ...context });
    const devices = devicesClient.getSnapshot();
    const remoteInstanceId =
      expectedInstanceId ??
      devices.states[hostId]?.runtime?.instanceId ??
      devices.workspaces[hostId]?.target.instanceId;
    return Promise.resolve(navigate({ kind: "devices", hostId, remoteInstanceId, remoteView: "agent-settings" })).then(
      (accepted) => {
        if (accepted) setAgentSettingsVisit((value) => value + 1);
        return accepted;
      },
    );
  };
  const page = (kind: PlainKind | "browser" | "groups" | "devices") => {
    if (kind === "agent-settings" && route.kind === "devices" && route.hostId)
      return openAgentSettingsDevice(route.hostId, route.remoteInstanceId);
    const previous = rememberedRoutes.current.get(kind);
    if (kind === "devices" && previous?.kind === "devices" && previous.remoteView === "agent-settings")
      return navigate({ kind: "devices", hostId: previous.hostId, ...context });
    return navigate({
      ...previous,
      ...context,
      ...(kind === "browser" ? { browserAgentId: selectedAgent } : {}),
      kind,
    } as WorkbenchRoute);
  };
  const deviceRequest = useMemo(
    () =>
      route.kind === "devices" && route.hostId
        ? {
            hostId: route.hostId,
            conversationId: route.remoteConversationId,
            agentId: route.remoteAgentId,
            projectId: route.remoteProjectId,
            view: route.remoteView,
            cronRunId: route.remoteCronRunId,
            documentId: route.remoteDocumentId,
            instanceId: route.remoteInstanceId,
            groupId: route.groupId,
            groupName: groupsState.groups.find((group) => group.id === route.groupId)?.name,
            openWorkspace: !!(
              route.remoteConversationId ||
              route.remoteAgentId ||
              route.remoteProjectId ||
              route.remoteView ||
              route.remoteCronRunId ||
              route.remoteDocumentId ||
              route.groupId
            ),
            nonce:
              route.remoteView === "agent-settings"
                ? agentSettingsVisit
                : route.remoteDocumentId
                  ? remoteDocumentVisit
                  : 0,
          }
        : undefined,
    [route, groupsState.groups, agentSettingsVisit, remoteDocumentVisit],
  );
  useEffect(() => {
    if (route.kind === "devices" && route.groupId && desktop.status === "ready")
      void groupsClient.reload().catch(() => {});
  }, [route, groupsClient, desktop.status]);
  const [theme, setTheme] = useState(readWorkbenchTheme);
  const [nativeDark, setNativeDark] = useState(systemPrefersDark);
  const dark = theme === "dark" || (theme === "system" && nativeDark);
  const setDark = (enabled: boolean) => setTheme(enabled ? "dark" : "light");
  useEffect(() => {
    if (theme !== "system" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const refresh = () => setNativeDark(media.matches);
    refresh();
    media.addEventListener("change", refresh);
    return () => media.removeEventListener("change", refresh);
  }, [theme]);
  useEffect(() => {
    applyWorkbenchTheme(dark);
    localStorage.setItem("cwb-workbench-theme", theme);
  }, [dark, theme]);
  const agent = snapshot?.agents.find((value) => value.id === selectedAgent);
  const previousHomeDraft =
    previousHome.current?.instanceId === desktop.instanceId && previousHome.current
      ? quickState.drafts.get(`private:${previousHome.current.agentId}`)
      : undefined;
  const pendingHomeAgent =
    previousHomeDraft && !previousHomeDraft.receipt
      ? snapshot?.agents.find((item) => item.id === previousHome.current?.agentId)
      : undefined;
  const homeAgent =
    mode === "welcome" && primaryPreferences?.defaultCwd
      ? pendingHomeAgent &&
        (pendingHomeAgent.archived || previousHomeDraft?.text || previousHomeDraft?.pending || !defaultAgent)
        ? pendingHomeAgent
        : defaultAgent && (agent?.archived ? defaultAgent : agent)
      : undefined;
  useEffect(() => {
    if (homeAgent) previousHome.current = { instanceId: desktop.instanceId, agentId: homeAgent.id };
  }, [desktop.instanceId, homeAgent]);
  const agentEngine = snapshot?.engines.find((value) => value.id === agent?.engine);
  const navigationSourceProjects = snapshot?.projects ?? [];
  const project = navigationSourceProjects.find((value) => value.id === selectedProject);
  const navigationLists = deriveNavigationLists(
    { snapshot, projects: navigationSourceProjects, connected: ready, loading: desktop.status === "starting" },
    navigationFilters,
  );
  const {
    search,
    projects: navigationProjects,
    projectGroups: navigationProjectGroups,
    conversations,
    availability: navigationAvailability,
  } = navigationLists;
  const openConversation = (value: Conversation) => {
    navigate({ kind: "conversation", conversationId: value.id });
  };
  const beginConversation = (forProject = false, selected = project) => {
    const currentProject = forProject ? selected : undefined;
    if (currentProject?.archived) {
      const prior = quickState.drafts.get(`project:${currentProject.id}`);
      if (prior && !prior.receipt)
        navigate({ kind: "project-conversation", projectId: currentProject.id, agentId: prior.agentId });
      return;
    }
    const defaults = primaryPreferences;
    if (!defaults) {
      setNavigationError("请先读取工作台默认设置，再开始新会话。");
      page("preferences");
      return;
    }
    const retained = !currentProject && agent?.archived ? quickState.drafts.get(`private:${agent.id}`) : undefined;
    const candidate =
      currentProject?.defaultAgentId ??
      (agent && (!agent.archived || (retained && !retained.receipt)) ? agent : (defaultAgent ?? firstAvailableAgent))
        ?.id;
    const key = currentProject ? `project:${currentProject.id}` : `private:${candidate ?? ""}`;
    quickClient.begin(key, candidate ?? "", defaults, currentProject);
    if (currentProject) navigate({ kind: "project-conversation", projectId: currentProject.id, agentId: candidate });
    else navigate({ kind: "create-conversation", agentId: candidate });
  };
  const beginProjectConversation = (target = project) => beginConversation(true, target);
  const beginDirectoryConversation = (source: Conversation, cwd: string) => {
    const draftId = quickClient.beginInDirectory(source, cwd);
    navigate({ kind: "directory-conversation", draftId });
  };
  useEffect(() => {
    if (snapshot?.projects) projectClient.observe(snapshot.projects);
  }, [projectClient, snapshot?.projects]);
  const projectDraft = project && quickState.drafts.get(`project:${project.id}`);
  const canResumeProjectDraft = !!projectDraft && !projectDraft.receipt;
  const quickDraftKey =
    route.kind === "project-conversation" && project && (!project.archived || canResumeProjectDraft)
      ? `project:${project.id}`
      : route.kind === "create-conversation"
        ? `private:${route.agentId ?? ""}`
        : undefined;
  useEffect(() => {
    if (route.kind === "project-editor") {
      if (route.projectId && !project) return;
      setProjectDraftKey(project ? projectClient.editDraft(project) : projectClient.createDraft());
    }
    if (quickDraftKey && primaryPreferences)
      quickClient.begin(
        quickDraftKey,
        route.kind === "project-conversation"
          ? (route.agentId ?? project?.defaultAgentId ?? "")
          : route.kind === "create-conversation"
            ? (route.agentId ?? "")
            : "",
        primaryPreferences,
        route.kind === "project-conversation" ? project : undefined,
      );
  }, [route, project, projectClient, quickClient, primaryPreferences, selectedAgent, quickDraftKey]);
  const executions = snapshot?.executions.filter((value) => value.conversationId === selectedConversation) ?? [];
  const requests = snapshot?.pending.filter((value) => value.conversationId === selectedConversation) ?? [];
  return {
    ...session,
    snapshot,
    beginAgentSetup,
    agentSetupFromSettings,
    quickState,
    directoryDraft,
    beginDirectoryConversation,
    quickDraftKey,
    preferencesState,
    primaryPreferences,
    homeAgent,
    projectState,
    workspaceOpen,
    setWorkspaceOpen,
    navigationSearch,
    setNavigationSearch,
    navigationScope,
    navigationFilters,
    updateNavigationFilters,
    resetNavigationFilters,
    navigationSourceProjects,
    navigationProjectGroups,
    navigationAvailability,
    sidebarCollapsed,
    setSidebarCollapsed,
    projectDraftKey,
    setProjectDraftKey,
    groupsState,
    bindingDrafts,
    agentDetailLeave,
    agentBinding,
    configurationChanged,
    quitting,
    requestQuit,
    route,
    navigate,
    navigationError,
    setNavigationError,
    capture,
    currentNavigation,
    mode,
    workspaceMode,
    restoreWorkspace,
    selectedConversation,
    conversation,
    selectedAgent,
    selectedProject,
    selectedGroup,
    browserAgent,
    context,
    page,
    deviceRequest,
    openAgentSettingsDevice,
    openKnowledgeDocument,
    dark,
    setDark,
    theme,
    setTheme,
    agent,
    agentEngine,
    project,
    search,
    navigationProjects,
    conversations,
    openConversation,
    beginConversation,
    beginProjectConversation,
    canResumeProjectDraft,
    executions,
    requests,
  };
}

export type WorkbenchShell = ReturnType<typeof useWorkbenchShell>;
