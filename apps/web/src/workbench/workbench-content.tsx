import { nativeImportReturn } from "./features/native-sessions/dock-navigation";
import { NativeEntryContext } from "./features/native-sessions/entry";
import { NativeImport } from "./features/native-sessions/import";
import type { WorkbenchRoute } from "./navigation/routes";
import { NativeDockNavigation, nativeConversationKey } from "./features/native-sessions/dock-navigation";
import { NativeWorkspace } from "./features/native-sessions/workspace";
import { useNativeDirectory } from "./features/native-sessions/directory";
import { agentSettingsKey } from "./features/agent-profile-drafts";
import { presentationClasses } from "./components/ui/color-classes";
import { WorkbenchMain } from "./components/ui/workbench-frame";
import { PanelHeader } from "./components/ui/panel";
import { FieldDescription } from "./components/ui/field-description";
import { ConnectionNotice } from "./components/ui/status";
import type { BackAction } from "./components/ui/back-button";
import { AgentSettingsDirectory } from "./features/agent-settings-directory";
import type { useAppearanceSettings } from "./components/appearance";
import { ConnectedKnowledgePage as KnowledgePage } from "./features/knowledge-page";
import { ConnectedGroupsPage as GroupsPage } from "./features/groups-page";
import { ConnectedBrowserPage as BrowserPage } from "./features/browser/page";
import type { WorkbenchSurface } from "./layout/conversation-dock";
import { CronSourceNavigation } from "./features/cron/source";
import { workerPendingSource, requestKey } from "./features/pending/target";
import { PendingCenterButton, usePendingCenter } from "./features/pending/center";
import { hasLocalPrimaryServer } from "@cwb/desktop-contracts";
import { ExecutionOptionsArchives } from "./features/execution-preferences/archives";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useCallback,
  useState,
  useContext,
  useSyncExternalStore,
  type ComponentProps,
  type ComponentType,
} from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { WorkbenchPreferences } from "@cwb/runtime-core";
import { errorMessage } from "./client";
import { Button } from "./components/ui/button";

import { useWorkbenchClients } from "./clients-context";
import type { WorkbenchShell } from "./use-workbench-shell";

/** Each page suspends independently so hidden resident pages never hide the active route.
 * Resident pages still mount on startup and keep their existing active-gated effects and drafts.
 */
function routePage<Props extends object>(load: () => Promise<{ default: ComponentType<Props> }>) {
  const Page = lazy(load);
  return function RoutePage(props: Props) {
    return (
      <Suspense fallback={null}>
        <Page {...props} />
      </Suspense>
    );
  };
}

const PrimaryDock = routePage(async () => {
  const module = await import("./primary-dock");
  return { default: module.PrimaryDock };
});
const AgentConfiguration = routePage(async () => {
  const module = await import("./features/agent-configuration");
  return { default: module.ConnectedAgentConfiguration };
});
const CreateAgent = routePage(async () => {
  const module = await import("./features/create-forms");
  return { default: module.ConnectedCreateAgent };
});
const CronPage = routePage(async () => {
  const module = await import("./features/cron-page");
  return { default: module.ConnectedCronPage };
});
const DevicesPage = routePage(async () => {
  const module = await import("./features/devices-page");
  return { default: module.ConnectedDevicesPage };
});
const EngineConfigurations = routePage(async () => {
  const module = await import("./features/engine-configurations");
  return { default: module.ConnectedEngineConfigurations };
});
const LocalServerPage = routePage(async () => {
  const module = await import("./features/local-server/page");
  return { default: module.ConnectedLocalServerPage };
});
const PreferencesPage = routePage(async () => {
  const module = await import("./features/preferences/page");
  return { default: module.ConnectedPreferencesPage };
});
import { ConnectedProjectEditor as ProjectEditor, ConnectedProjectPage as ProjectPage } from "./features/projects/page";
const QuickConversation = routePage(async () => {
  const module = await import("./features/quick-conversation/page");
  return { default: module.ConnectedQuickConversation };
});
const ResourcesPage = routePage(async () => {
  const module = await import("./features/resources-page");
  return { default: module.ConnectedResourcesPage };
});
const WelcomeRoute = routePage(async () => {
  const module = await import("./welcome-route");
  return { default: module.WelcomeRoute };
});

function HomeConversation({
  defaults,
  agentId,
  consumeSetupDraft,
  ...props
}: ComponentProps<typeof QuickConversation> & {
  defaults: WorkbenchPreferences;
  agentId: string;
  consumeSetupDraft(key: string): void;
}) {
  const { quickClient } = useWorkbenchClients();
  const [prepared, setPrepared] = useState(false);
  const { draftKey, ready } = props;
  useEffect(() => {
    if (!ready) return;
    quickClient.begin(draftKey, agentId, defaults);
    consumeSetupDraft(draftKey);
    if (!prepared) setPrepared(true);
    const draft = quickClient.getState().drafts.get(draftKey);
    if (draft && draft.preferencesRevision !== defaults.revision && !draft.text && !draft.cwd)
      void quickClient.reloadDefaults(draftKey, async () => defaults);
  }, [quickClient, draftKey, agentId, defaults, prepared, ready, consumeSetupDraft]);
  return prepared ? (
    <QuickConversation
      {...props}
      onCancel={() => {
        quickClient.begin(draftKey, agentId, defaults);
      }}
    />
  ) : (
    <p role="status">正在准备会话输入区…</p>
  );
}

export function WorkbenchContent({
  shell,
  bridge,
  clientKind,
  setAppearance,
}: {
  shell: WorkbenchShell;
  bridge: DesktopBridge;
  clientKind: "electron" | "dashboard";
  setAppearance: ReturnType<typeof useAppearanceSettings>["setAppearance"];
}) {
  const nativeEntry = useContext(NativeEntryContext);
  const {
    quickDraftKey,
    directoryDraft,
    preferencesState,
    primaryPreferences,
    homeAgent,
    projectDraftKey,
    setProjectDraftKey,
    bindingDrafts,
    agentDetailLeave,
    configurationChanged,
    route,
    navigate,
    navigationError,
    setNavigationError,
    capture,
    currentNavigation,
    mode,
    conversation,
    selectedAgent,
    selectedProject,
    browserAgent,
    context,
    page,
    deviceRequest,
    openAgentSettingsDevice,
    agent,
    project,
    openConversation,
    beginProjectConversation,
    canResumeProjectDraft,
    desktop,
    snapshot,
    error,
    refresh,
    ready,
  } = shell;
  const [engineBack, setEngineBack] = useState<BackAction>();
  useEffect(() => {
    if (mode !== "engine-configurations") setEngineBack(undefined);
  }, [mode]);
  const openEngineSettings = async (back: BackAction) => {
    if (await page("engine-configurations")) setEngineBack(back);
  };
  const returnToAgentDetails = (agentId: string) => ({
    label: "返回 Agent 详情",
    onBack: () => void navigate({ kind: "agent-configuration", agentId }),
  });
  const pendingCenter = usePendingCenter();
  const [focusedCronRun, setFocusedCronRun] = useState<string>();
  const homeDraftKey = homeAgent && `private:${homeAgent.id}`;
  const { quickClient, preferencesClient, projectClient, engineConfigurationsClient, devicesClient, browserClient } =
    useWorkbenchClients();
  const devicesState = useSyncExternalStore(devicesClient.subscribe, devicesClient.getSnapshot);
  useEffect(() => {
    if (mode === "agent-settings" && ready) void devicesClient.inventory().catch(() => {});
  }, [mode, ready, devicesClient]);
  const [setupDraft, setSetupDraft] = useState<{ owner?: string; text: string }>();
  const setupText = setupDraft?.owner === desktop.instanceId ? (setupDraft?.text ?? "") : "";
  const consumeSetupDraft = useCallback(
    (key: string) => {
      if (!setupText) return;
      const draft = quickClient.getState().drafts.get(key);
      if (!draft || draft.text || draft.pending || draft.busy || draft.receipt) return;
      quickClient.change(key, { text: setupText });
      setSetupDraft(undefined);
    },
    [quickClient, setupText],
  );
  function renderBrowser(native: boolean, active = true) {
    return (
      <BrowserPage
        nativeControl={native}
        snapshot={snapshot}
        requestedAgent={browserAgent}
        onSelectAgent={(browserAgentId) => navigate({ kind: "browser", ...context, browserAgentId })}
        ready={ready && active}
        onPending={pendingCenter.count ? pendingCenter.open : undefined}
        onSource={(id) => {
          const value = snapshot?.conversations.find((item) => item.id === id);
          if (value?.purpose) {
            navigate({ kind: "groups", ...context, groupId: value.purpose.groupId });
          } else if (value && !value.purpose) {
            openConversation(value);
          } else setNavigationError("原任务暂时无法打开，请核对本机状态。");
        }}
      />
    );
  }
  const nativeEntries = useNativeDirectory(bridge, ready && mode === "project", desktop.instanceId);
  function renderProject(target: NonNullable<typeof project>, active = true) {
    return (
      <ProjectPage
        key={target.id}
        project={target}
        pending={snapshot?.pending}
        executions={snapshot?.executions}
        takeovers={snapshot?.browserTakeoverRequests}
        canResumeDraft={canResumeProjectDraft && project?.id === target.id}
        nativeConversations={nativeEntries.filter((entry) => entry.projectId === target.id)}
        onNativeConversation={(entry) =>
          navigate({
            kind: "native-conversation",
            associationId: entry.id,
            nativeDeviceId: entry.deviceId,
            projectId: target.id,
          })
        }
        conversations={snapshot?.conversations.filter((value) => !value.purpose && value.projectId === target.id) ?? []}
        agents={snapshot?.agents ?? []}
        ready={ready}
        knowledge={
          active
            ? {
                read: (offset) => bridge.knowledgeList({ scope: "project", scopeId: target.id, offset, limit: 20 }),
                open: (documentId) => navigate({ kind: "knowledge", documentId }),
              }
            : undefined
        }
        onEdit={() => {
          setProjectDraftKey(projectClient.editDraft(target));
          navigate({ kind: "project-editor", ...context, projectId: target.id });
        }}
        onNewConversation={() => beginProjectConversation(target)}
        onNewNativeConversation={() => nativeEntry?.launch({ kind: "start", project: target })}
        onConversation={openConversation}
      />
    );
  }
  function renderAgent(agent: NonNullable<typeof shell.agent>, directory = false) {
    return (
      <AgentConfiguration
        embedded={directory}
        key={agent.id}
        profileScope={shell.desktop.instanceId}
        back={directory ? undefined : { label: "返回 Agent 设置", onBack: () => page("agent-settings") }}
        agent={agent}
        ready={ready}
        leaveRegistration={agentDetailLeave}
        bindingDirty={() => bindingDrafts.current.has(agentSettingsKey(shell.desktop.instanceId ?? "local", agent.id))}
        onSaveProfile={async (profile) => {
          try {
            return await bridge.updateAgentProfile({ agentId: agent.id, profile });
          } finally {
            await refresh().catch(() => {});
          }
        }}
        onSetArchived={async (archived) => {
          await bridge.setAgentArchived({ agentId: agent.id, archived });
          await Promise.all([refresh(), preferencesClient.refresh()]);
        }}
        onSetPaused={async (paused) => {
          await bridge.setAgentPaused({ agentId: agent.id, paused });
          await refresh();
        }}
        primaryConnection={{
          bridge,
          drafts: bindingDrafts.current,
          onManage: () => void openEngineSettings(returnToAgentDetails(agent.id)),
          onEditProfile: (profile) => {
            if (!engineConfigurationsClient.locked()) {
              engineConfigurationsClient.select(profile, agent.id);
              engineConfigurationsClient.patch("tab", "manual");
            }
            void openEngineSettings(returnToAgentDetails(agent.id));
          },
          onBound: configurationChanged,
        }}
      />
    );
  }
  function renderManagement(kind: string, active = true) {
    switch (kind) {
      case "preferences":
        return active ? (
          <PreferencesPage
            snapshot={snapshot}
            ready={ready}
            theme={shell.theme}
            setTheme={shell.setTheme}
            setAppearance={setAppearance}
            quitting={shell.quitting}
            onQuit={shell.requestQuit}
            desktopBridge={clientKind === "electron" ? bridge : undefined}
            renderEngines={(active) => (
              <EngineConfigurations
                sidebarManaged={false}
                active={active}
                ready={ready}
                onChanged={configurationChanged}
                applyNativeDefaults={false}
                nativeDefaults={preferencesState.nativeDefaults}
                authorizeSource={(input) => bridge.selectPrimarySource(input)}
              />
            )}
            openLocalServer={clientKind === "electron" ? () => page("local-server") : undefined}
          />
        ) : null;
      case "agent-settings": {
        const selected =
          mode === "agent-configuration"
            ? agent
            : (snapshot?.agents.find((item) => item.id === shell.selectedAgent && !item.archived) ??
              snapshot?.agents.find((item) => !item.archived) ??
              snapshot?.agents[0]);
        return (
          <AgentSettingsDirectory
            agents={snapshot?.agents}
            hosts={devicesState.hosts}
            onDevice={openAgentSettingsDevice}
            ready={ready}
            selectedAgent={selected?.id}
            details={active && selected && renderAgent(selected, true)}
            allowSectionChange={() => agentDetailLeave.current?.() ?? true}
            engines={(sidebarHeader) => (
              <EngineConfigurations
                sidebarHeader={sidebarHeader}
                active={active}
                ready={ready}
                onChanged={configurationChanged}
                nativeDefaults={preferencesState.nativeDefaults}
                authorizeSource={(input) => bridge.selectPrimarySource(input)}
              />
            )}
            onCreate={() => shell.beginAgentSetup(true)}
            onAgent={(agentId) => navigate({ kind: "agent-configuration", agentId })}
            onEngines={() =>
              void openEngineSettings({ label: "返回 Agent 设置", onBack: () => void page("agent-settings") })
            }
          />
        );
      }
      case "resources":
        return active ? (
          <ResourcesPage
            ready={ready}
            agents={snapshot?.agents ?? []}
            openSkillFolder={
              clientKind === "electron" && hasLocalPrimaryServer(shell.desktop)
                ? (id) => bridge.openSkillFolder(id)
                : undefined
            }
          />
        ) : null;
      case "devices":
        return (
          <DevicesPage
            dark={shell.dark}
            requested={deviceRequest}
            leaveRegistration={agentDetailLeave}
            onOpenGroup={(groupId) => navigate({ kind: "groups", ...context, groupId })}
            onAgentDevice={openAgentSettingsDevice}
            onSelectHost={(hostId) => navigate({ kind: "devices", ...context, hostId }, true)}
            onSelectConversation={(hostId, remoteConversationId) => {
              if (currentNavigation() && route.kind === "devices" && route.hostId === hostId)
                navigate(
                  {
                    kind: "devices",
                    ...context,
                    hostId,
                    remoteConversationId,
                    ...(remoteConversationId === undefined && route.remoteView === "agent-settings"
                      ? { remoteView: "conversation" as const }
                      : {}),
                  },
                  true,
                );
            }}
            active={active}
            desktop={desktop}
            onProgramsChanged={() => void refresh()}
            onLocal={() => page("welcome")}
          />
        );
      case "cron":
        return (
          <CronPage
            focusedRun={focusedCronRun}
            onConfigureAgent={(agentId) => navigate({ kind: "agent-configuration", ...context, agentId })}
            snapshot={snapshot}
            active={active}
            ready={ready}
            onConversation={(id) => {
              const value = snapshot?.conversations.find((conversation) => conversation.id === id);
              if (value?.purpose) navigate({ kind: "groups", ...context, groupId: value.purpose.groupId });
              else if (value) openConversation(value);
            }}
          />
        );
      default:
        return null;
    }
  }
  const nativeOrigins = useRef(new Map<string, { route: WorkbenchRoute; restoreImport?: () => void }>());
  function renderSurface(
    surface: WorkbenchSurface,
    active: boolean,
    detached: boolean,
    rename: (title: string, entity?: string) => void,
    tabId: string,
    close: () => void,
  ) {
    if (surface.kind === "native-conversation" && surface.nativeRoute) {
      const route = surface.nativeRoute;
      const remote = route.hostId ? devicesState.states[route.hostId] : undefined;
      const instance = surface.restoredNative
        ? route.hostId
          ? remote?.phase === "connected"
            ? remote.runtime?.instanceId
            : undefined
          : ready
            ? desktop.instanceId
            : undefined
        : route.hostId
          ? route.remoteInstanceId
          : desktop.instanceId;
      return (
        <NativeWorkspace
          key={JSON.stringify([desktop.instanceId, route.hostId, route.associationId, route.nativeDeviceId])}
          bridge={bridge}
          dark={shell.dark}
          active={active}
          onTitle={(title) => rename(title)}
          onRemoved={() => {
            close();
            navigate(
              nativeOrigins.current.get(nativeConversationKey(route))?.route ??
                (route.hostId
                  ? { kind: "devices", hostId: route.hostId, remoteView: "conversation" }
                  : { kind: "welcome" }),
            );
          }}
          deviceLabel={route.hostId ? devicesState.hosts.find((host) => host.id === route.hostId)?.name : "主 Server"}
          instanceId={instance}
          localDirectory={clientKind === "electron" && hasLocalPrimaryServer(desktop)}
          restored={surface.restoredNative}
          devices={ready ? devicesClient : undefined}
          hostId={route.hostId}
          projectCatalog={
            route.hostId
              ? !surface.restoredNative &&
                devicesState.workspaces[route.hostId]?.target.instanceId === route.remoteInstanceId
                ? devicesState.workspaces[route.hostId]?.snapshot.projects
                : undefined
              : snapshot?.projects
          }
          deviceId={route.nativeDeviceId}
          associationId={route.associationId}
          onBack={() => {
            const origin = nativeOrigins.current.get(nativeConversationKey(route));
            origin?.restoreImport?.();
            navigate(
              origin?.route ??
                (route.hostId
                  ? { kind: "devices", hostId: route.hostId, remoteView: "conversation" }
                  : route.projectId
                    ? { kind: "project", projectId: route.projectId }
                    : { kind: "welcome" }),
            );
          }}
        />
      );
    }
    if (surface.kind === "project") {
      const target = snapshot?.projects?.find(({ id }) => id === surface.entity);
      return target ? renderProject(target, active) : <p role="status">此项目当前不可用。</p>;
    }
    if (surface.kind === "groups")
      return (
        <GroupsPage
          preparePresentation={() => browserClient.coverPresentation()}
          bridge={bridge}
          snapshot={snapshot}
          active={active}
          ready={ready}
          selected={surface.entity}
          onSelect={(groupId) => navigate({ kind: "groups", ...context, groupId })}
          onOpenGroup={(groupId) => navigate({ kind: "groups", ...context, groupId })}
          onCronRun={(runId, hostId) => {
            if (hostId) navigate({ kind: "devices", ...context, hostId, remoteCronRunId: runId });
            else {
              setFocusedCronRun(runId);
              navigate({ kind: "cron", ...context });
            }
          }}
          onDevices={(hostId, conversationId, _groupName, groupId, remoteInstanceId, request) => {
            const navigation = navigate({
              kind: "devices",
              ...context,
              hostId,
              remoteConversationId: conversationId,
              groupId,
              remoteInstanceId,
            });
            const owner = desktop.instanceId;
            if (owner && hostId && remoteInstanceId && request && conversationId === request.conversationId) {
              void Promise.resolve(navigation)
                .then((accepted) => {
                  if (accepted === false) return;
                  pendingCenter.focusRequest?.(owner, {
                    source: workerPendingSource(owner, hostId, remoteInstanceId),
                    conversationId,
                    key: requestKey(request),
                  });
                })
                .catch(() => undefined);
            }
          }}
          onConfigureAgent={(agentId, hostId, remoteInstanceId) => {
            if (hostId) navigate({ kind: "devices", hostId, remoteInstanceId, remoteAgentId: agentId });
            else navigate({ kind: "agent-configuration", agentId });
          }}
          onPrivateConversation={({ agentId, cwd, remote }) => {
            if (!ready || desktop.status !== "ready" || !desktop.instanceId) return;
            if (remote) {
              const source = devicesClient.getSnapshot();
              const state = source.states[remote.hostId];
              if (state?.phase !== "connected" || state.runtime?.instanceId !== remote.instanceId) return;
              const adapter = devicesClient.quickAdapter(remote);
              devicesClient.syncQuickConnections();
              const draftId = adapter.quick.beginPrivateInDirectory(agentId, cwd);
              void Promise.resolve(
                navigate({
                  kind: "devices",
                  hostId: remote.hostId,
                  remoteInstanceId: remote.instanceId,
                  remoteDraftId: draftId,
                }),
              ).then((accepted) => {
                if (accepted === false) adapter.quick.close(draftId, () => true);
              });
            } else {
              const draftId = quickClient.beginPrivateInDirectory(agentId, cwd);
              void Promise.resolve(navigate({ kind: "directory-conversation", draftId })).then((accepted) => {
                if (accepted === false) quickClient.close(draftId, () => true);
              });
            }
          }}
          instanceId={desktop.instanceId}
          onBrowser={(agentId) => {
            navigate({ kind: "browser", ...context, browserAgentId: agentId });
          }}
        />
      );
    if (surface.kind === "knowledge")
      return (
        <KnowledgePage
          instanceId={desktop.instanceId}
          documentId={surface.entity}
          tabId={tabId}
          onDocumentTitle={rename}
          onOpenDocument={(documentId) => navigate({ kind: "knowledge", documentId })}
          ready={ready && active}
          navigationActive={
            active &&
            mode === "knowledge" &&
            route.kind === "knowledge" &&
            ("documentId" in route ? route.documentId : undefined) === surface.entity
          }
          pinTargets={snapshot ? { projects: snapshot.projects ?? [], agents: snapshot.agents } : undefined}
          onServiceCheck={() => void refresh()}
          referenceTargets={
            ready && desktop.instanceId && snapshot
              ? {
                  conversations: snapshot.conversations,
                  add: (id, path) => quickClient.addKnowledgeReference(desktop.instanceId!, id, path),
                  open: (id) => navigate({ kind: "conversation", conversationId: id }),
                }
              : undefined
          }
        />
      );
    if (surface.kind !== "browser")
      return (
        <div className="flex h-full min-h-0 min-w-0 flex-col overflow-auto">
          {renderManagement(surface.kind, active)}
        </div>
      );
    if (desktop.browserControl === "native" && detached)
      return (
        <section className="flex min-h-0 min-w-0 flex-col overflow-auto">
          <PanelHeader>
            <h2>浏览器</h2>
          </PanelHeader>
          <div className="flex flex-col items-start gap-3 p-3">
            <FieldDescription>原生网页由主窗口呈现。</FieldDescription>
            <Button
              type="button"
              onClick={() => {
                if (detached) window.cwbDockWindows?.focus(null);
                navigate({ kind: "browser", ...context });
              }}
            >
              打开主窗口浏览器
            </Button>
          </div>
        </section>
      );
    return active && (desktop.browserControl !== "native" || mode === "browser") ? (
      <div className="flex h-full min-h-0 min-w-0 flex-col">{renderBrowser(desktop.browserControl === "native")}</div>
    ) : null;
  }
  const content = (
    <WorkbenchMain>
      {nativeEntry?.entry && (
        <NativeImport
          key={JSON.stringify([
            desktop.instanceId,
            nativeEntry.entry.kind,
            nativeEntry.entry.hostId,
            nativeEntry.entry.project?.id,
          ])}
          bridge={bridge}
          devices={devicesClient}
          initialHost={nativeEntry.entry.hostId}
          initialProject={nativeEntry.entry.project}
          initialStarting={nativeEntry.entry.kind === "start"}
          ownerInstance={desktop.instanceId}
          restored={nativeImportReturn(
            bridge,
            nativeEntry.entry.hostId,
            nativeEntry.entry.project?.id,
            desktop.instanceId,
          )}
          sidebar={nativeEntry.sidebar}
          onClose={nativeEntry.close}
        />
      )}
      <div hidden={!!nativeEntry?.entry} className={nativeEntry?.entry ? "hidden" : "contents"}>
        {pendingCenter.count > 0 && (
          <header
            className={`flex flex-none justify-end px-3 py-0.5 ${presentationClasses.dividerBottom}`}
            aria-label="工作台顶栏"
          >
            <PendingCenterButton />
          </header>
        )}
        <ExecutionOptionsArchives />
        <CronSourceNavigation.Provider
          value={(runId) => {
            setFocusedCronRun(runId);
            navigate({ kind: "cron", ...context });
          }}
        >
          <PrimaryDock shell={shell} bridge={bridge} renderSurface={renderSurface} />
        </CronSourceNavigation.Provider>
        {navigationError && <ConnectionNotice role="alert">{navigationError}</ConnectionNotice>}
        {(desktop.message || error || snapshot?.healthy === false) && (
          <ConnectionNotice role="alert">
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
          </ConnectionNotice>
        )}
        {!desktop.instanceId && renderManagement(mode)}
        {clientKind === "electron" && mode === "local-server" && (
          <LocalServerPage desktop={desktop} active onBack={() => page("preferences")} />
        )}
        <EngineConfigurations
          back={engineBack}
          active={mode === "engine-configurations"}
          ready={ready}
          onChanged={configurationChanged}
          nativeDefaults={preferencesState.nativeDefaults}
          authorizeSource={(input) => bridge.selectPrimarySource(input)}
        />
        {mode === "preferences" ||
        mode === "agent-settings" ||
        mode === "groups" ||
        mode === "local-server" ||
        mode === "devices" ||
        mode === "resources" ||
        mode === "cron" ||
        mode === "engine-configurations" ||
        mode === "knowledge" ? null : mode === "browser" ? (
          !desktop.instanceId ? (
            renderBrowser(desktop.browserControl === "native")
          ) : null
        ) : route.kind === "native-conversation" ? null : mode === "project-editor" && projectDraftKey ? (
          <ProjectEditor
            draftKey={projectDraftKey}
            backLabel={selectedProject ? "返回项目" : "返回工作台"}
            agents={snapshot?.agents}
            bridge={bridge}
            ready={ready}
            onCancel={() =>
              navigate(
                selectedProject
                  ? { kind: "project", projectId: selectedProject, agentId: selectedAgent }
                  : { kind: "welcome", agentId: selectedAgent },
              )
            }
            onSaved={(value) => {
              if (!currentNavigation()) return;
              navigate({ kind: "project", projectId: value.id, agentId: selectedAgent });
              void refresh();
            }}
          />
        ) : mode === "project-conversation" && project && quickDraftKey ? (
          <QuickConversation
            draftKey={quickDraftKey}
            snapshot={snapshot}
            ready={ready}
            onCancel={() =>
              selectedProject && navigate({ kind: "project", projectId: selectedProject, agentId: selectedAgent })
            }
            onCreated={(value) => {
              if (!currentNavigation()) return;
              openConversation(value);
              void refresh();
            }}
            onConfigure={(id) => {
              navigate({ kind: "agent-configuration", ...context, agentId: id });
            }}
            onReloadDefaults={() => preferencesClient.readDefaults()}
          />
        ) : mode === "project" && desktop.instanceId ? null : (mode === "project" ||
            (mode === "project-conversation" && !quickDraftKey)) &&
          project ? (
          renderProject(project)
        ) : mode === "agent-configuration" && agent ? (
          !desktop.instanceId ? (
            renderAgent(agent)
          ) : null
        ) : mode === "create-agent" ? (
          <CreateAgent
            bridge={bridge}
            engines={snapshot?.engines ?? []}
            firstAgent={snapshot ? snapshot.agents.length === 0 : undefined}
            backLabel={shell.agentSetupFromSettings ? "返回 Agent 设置" : "返回工作台"}
            onCancel={() => page(shell.agentSetupFromSettings ? "agent-settings" : "welcome")}
            onConfigure={() => {
              engineConfigurationsClient.patch("tab", "import");
              void openEngineSettings({ label: "返回新建 Agent", onBack: () => void page("create-agent") });
            }}
            onCreated={(value, receipt) => {
              if (!currentNavigation()) return;
              const current = capture();
              void (async () => {
                await Promise.all([refresh(), preferencesClient.refresh()]);
                if (!current()) return;
                const defaults = preferencesClient.getState().value;
                if (receipt.configurationId && defaults) {
                  const key = quickClient.begin(`private:${value.id}`, value.id, defaults);
                  consumeSetupDraft(key);
                  navigate({ kind: "create-conversation", agentId: value.id });
                } else navigate({ kind: "agent-configuration", agentId: value.id });
              })().catch((failure) => {
                if (!current()) return;
                setNavigationError(errorMessage(failure, "Agent 已创建，读取后续状态失败，请核对。"));
                navigate({ kind: "agent-configuration", agentId: value.id });
              });
            }}
          />
        ) : (mode === "create-conversation" && quickDraftKey) || directoryDraft ? (
          <QuickConversation
            draftKey={directoryDraft?.key ?? quickDraftKey!}
            snapshot={snapshot}
            ready={ready}
            onCancel={() => {
              if (directoryDraft?.sourceConversationId)
                navigate({ kind: "conversation", conversationId: directoryDraft.sourceConversationId });
              else page("welcome");
            }}
            onCreated={(value) => {
              if (!currentNavigation()) return;
              openConversation(value);
              void refresh();
            }}
            onConfigure={(id) => {
              navigate({ kind: "agent-configuration", ...context, agentId: id });
            }}
            onRepairEngine={() => page("devices")}
            onReloadDefaults={() => preferencesClient.readDefaults()}
          />
        ) : mode === "conversation" && conversation && agent ? null : homeDraftKey &&
          homeAgent &&
          primaryPreferences &&
          (ready || shell.quickState.drafts.has(homeDraftKey)) ? (
          <HomeConversation
            key={`${desktop.instanceId}:${homeDraftKey}`}
            defaults={primaryPreferences}
            consumeSetupDraft={consumeSetupDraft}
            agentId={homeAgent.id}
            draftKey={homeDraftKey}
            snapshot={snapshot}
            ready={ready}
            onCreated={(value) => {
              if (!currentNavigation()) return;
              openConversation(value);
              void refresh();
            }}
            onConfigure={(id) => navigate({ kind: "agent-configuration", ...context, agentId: id })}
            onRepairEngine={() => page("devices")}
            onReloadDefaults={() => preferencesClient.readDefaults()}
          />
        ) : (
          <>
            <div className="flex flex-wrap justify-center gap-2 px-3 pt-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!ready}
                onClick={() => nativeEntry?.launch({ kind: "import", project })}
              >
                导入原生会话
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!ready}
                onClick={() => nativeEntry?.launch({ kind: "start", project })}
              >
                新建原生会话
              </Button>
            </div>
            <WelcomeRoute
              shell={shell}
              draft={setupText}
              setDraft={(text) => setSetupDraft({ owner: desktop.instanceId, text })}
            />
          </>
        )}
      </div>
    </WorkbenchMain>
  );
  return (
    <NativeDockNavigation.Provider
      value={(target, restoreImport) => {
        nativeEntry?.close();
        const key = nativeConversationKey(target);
        if (route.kind !== "native-conversation") nativeOrigins.current.set(key, { route, restoreImport });
        navigate(target);
      }}
    >
      {content}
    </NativeDockNavigation.Provider>
  );
}
