import type { DesktopBridge } from "@cwb/desktop-contracts";
import { errorMessage } from "./client";
import { Button } from "./components/ui/button";
import { ConversationRoute } from "./conversation-route";
import { ConnectedAgentConfiguration as AgentConfiguration } from "./features/agent-configuration";
import { ConnectedAgentResources as AgentResources } from "./features/agent-resources";
import { AuthorizationPage } from "./features/authorization-page";
import { ConnectedBrowserPage as BrowserPage } from "./features/browser/page";
import { ConnectedCreateAgent as CreateAgent } from "./features/create-forms";
import { ConnectedCronPage as CronPage } from "./features/cron-page";
import { ConnectedDevicesPage as DevicesPage } from "./features/devices-page";
import { EngineBinding } from "./features/engine-binding";
import { ConnectedEngineConfigurations as EngineConfigurations } from "./features/engine-configurations";
import { ConnectedGroupsPage as GroupsPage } from "./features/groups-page";
import { ConnectedKnowledgePage as KnowledgePage } from "./features/knowledge-page";
import { ConnectedLocalServerPage as LocalServerPage } from "./features/local-server/page";
import { ConnectedPreferencesPage as PreferencesPage } from "./features/preferences/page";
import { ConnectedProjectEditor as ProjectEditor, ConnectedProjectPage as ProjectPage } from "./features/projects/page";
import { ConnectedQuickConversation as QuickConversation } from "./features/quick-conversation/page";
import { ConnectedResourcesPage as ResourcesPage } from "./features/resources-page";
import { WelcomeRoute } from "./welcome-route";

import { useWorkbenchClients } from "./clients-context";
import type { WorkbenchShell } from "./use-workbench-shell";

export function WorkbenchContent({
  shell,
  bridge,
  clientKind,
}: {
  shell: WorkbenchShell;
  bridge: DesktopBridge;
  clientKind: "electron" | "dashboard";
}) {
  const {
    returnToAgentSetup,
    setReturnToAgentSetup,
    quickDraftKey,
    setQuickDraftKey,
    preferencesState,
    projectDraftKey,
    setProjectDraftKey,
    bindingDrafts,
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
    selectedGroup,
    browserAgent,
    context,
    page,
    deviceRequest,
    agent,
    project,
    openConversation,
    beginProjectConversation,
    desktop,
    snapshot,
    error,
    refresh,
    ready,
  } = shell;
  const { quickClient, preferencesClient, projectClient, engineConfigurationsClient } = useWorkbenchClients();
  return (
    <main className="workspace-body">
      {navigationError && (
        <div className="connection-banner" role="alert">
          {navigationError}
        </div>
      )}
      {(desktop.message || error || snapshot?.healthy === false) && (
        <div role="alert" className="connection-banner">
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
        </div>
      )}
      {ready && preferencesState.value && !preferencesState.value.onboardingHandled && (
        <aside className="connection-banner" aria-label="首次配置提示">
          <p>首次使用？可以从当前 Server 的 Codex 或 Claude 原生配置导入。导入需要预览并明确确认，不会持续同步。</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              engineConfigurationsClient.patch("tab", "import");
              page("engine-configurations");
            }}
          >
            去预览导入
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={preferencesState.busy || preferencesState.unknown}
            onClick={() => void preferencesClient.save({ onboardingHandled: true }, true)}
          >
            不再提醒
          </Button>
          {preferencesState.error && <p role="alert">{preferencesState.error} 请到默认设置只读核对。</p>}
        </aside>
      )}
      {mode === "preferences" && (
        <PreferencesPage snapshot={snapshot} ready={ready} onConfigure={() => page("engine-configurations")} />
      )}
      {clientKind === "electron" && mode === "local-server" && <LocalServerPage desktop={desktop} active />}
      <DevicesPage
        requested={deviceRequest}
        onSelectHost={(hostId) => navigate({ kind: "devices", ...context, hostId })}
        onSelectConversation={(hostId, remoteConversationId) => {
          if (currentNavigation() && route.kind === "devices" && route.hostId === hostId)
            navigate({ kind: "devices", ...context, hostId, remoteConversationId });
        }}
        active={mode === "devices"}
        desktop={desktop}
        onLocal={() => page("welcome")}
      />
      <GroupsPage
        bridge={bridge}
        snapshot={snapshot}
        active={mode === "groups"}
        ready={ready}
        selected={selectedGroup}
        onSelect={(groupId) => navigate({ kind: "groups", ...context, groupId })}
        onDevices={(hostId, conversationId, _groupName, groupId) => {
          navigate({ kind: "devices", ...context, hostId, remoteConversationId: conversationId, groupId });
        }}
        onAuthorizations={() => page("authorizations")}
        onBrowser={(agentId) => {
          navigate({ kind: "browser", ...context, browserAgentId: agentId });
        }}
      />
      {mode === "engine-configurations" && returnToAgentSetup && (
        <div className="project-context-bar">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setReturnToAgentSetup(false);
              page("create-agent");
            }}
          >
            返回新建 Agent
          </Button>
          <span>创建草稿已保留，导入后可直接选择此配置。</span>
        </div>
      )}
      <EngineConfigurations
        active={mode === "engine-configurations"}
        ready={ready}
        onChanged={configurationChanged}
        nativeDefaults={preferencesState.nativeDefaults}
        authorizeSource={(input) => bridge.selectPrimarySource(input)}
      />
      <CronPage
        snapshot={snapshot}
        active={mode === "cron"}
        ready={ready}
        onConversation={(id) => {
          const value = snapshot?.conversations.find((conversation) => !conversation.purpose && conversation.id === id);
          if (value) {
            openConversation(value);
          }
        }}
      />
      {mode === "preferences" ||
      mode === "groups" ||
      mode === "local-server" ||
      mode === "devices" ||
      mode === "cron" ||
      mode === "engine-configurations" ? null : mode === "browser" ? (
        <BrowserPage
          nativeControl={desktop?.browserControl === "native"}
          snapshot={snapshot}
          requestedAgent={browserAgent}
          onSelectAgent={(browserAgentId) => navigate({ kind: "browser", ...context, browserAgentId })}
          ready={ready}
          onAuthorizations={() => page("authorizations")}
          onSource={(id) => {
            const value = snapshot?.conversations.find((item) => item.id === id);
            if (value?.purpose?.kind === "group-member") {
              navigate({ kind: "groups", ...context, groupId: value.purpose.groupId });
            } else if (value && !value.purpose) {
              openConversation(value);
            } else setNavigationError("原任务暂时无法打开，请核对本机状态。");
          }}
        />
      ) : mode === "project-editor" && projectDraftKey ? (
        <ProjectEditor
          draftKey={projectDraftKey}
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
          onReloadDefaults={async () => {
            await preferencesClient.refresh();
            return preferencesClient.getState().value;
          }}
        />
      ) : mode === "project" && project ? (
        <ProjectPage
          key={project.id}
          project={project}
          conversations={
            snapshot?.conversations.filter((value) => !value.purpose && value.projectId === project.id) ?? []
          }
          agents={snapshot?.agents ?? []}
          ready={ready}
          onEdit={() => {
            setProjectDraftKey(projectClient.editDraft(project));
            navigate({ kind: "project-editor", ...context });
          }}
          onNewConversation={beginProjectConversation}
          onConversation={openConversation}
        />
      ) : mode === "knowledge" ? (
        <KnowledgePage ready={ready} onServiceCheck={() => void refresh()} />
      ) : mode === "resources" ? (
        <ResourcesPage ready={ready} agents={snapshot?.agents ?? []} />
      ) : mode === "authorizations" && snapshot ? (
        <AuthorizationPage
          bridge={bridge}
          snapshot={snapshot}
          ready={ready}
          onRefresh={() => void refresh()}
          onOpenConversation={(conversationId) => {
            const value = snapshot.conversations.find((item) => item.id === conversationId);
            if (value?.purpose) {
              if (value.purpose.kind === "group-member") {
                navigate({ kind: "groups", ...context, groupId: value.purpose.groupId });
              }
              return;
            }
            if (value) {
              openConversation(value);
            }
          }}
        />
      ) : mode === "agent-configuration" && agent ? (
        <AgentConfiguration
          key={agent.id}
          agent={agent}
          ready={ready}
          connection={
            <>
              <EngineBinding
                bridge={bridge}
                agentId={agent.id}
                engine={agent.engine}
                ready={ready}
                drafts={bindingDrafts.current}
                onManage={() => page("engine-configurations")}
                onBound={configurationChanged}
              />
              <AgentResources agentId={agent.id} ready={ready} onManage={() => page("resources")} />
            </>
          }
        />
      ) : mode === "create-agent" ? (
        <CreateAgent
          bridge={bridge}
          engines={snapshot?.engines ?? []}
          onCancel={() => page("welcome")}
          onConfigure={() => {
            setReturnToAgentSetup(true);
            engineConfigurationsClient.patch("tab", "import");
            page("engine-configurations");
          }}
          onCreated={(value, receipt) => {
            if (!currentNavigation()) return;
            setReturnToAgentSetup(false);
            const current = capture();
            void (async () => {
              await Promise.all([refresh(), preferencesClient.refresh()]);
              if (!current()) return;
              const defaults = preferencesClient.getState().value;
              if (receipt.configurationId && defaults) {
                setQuickDraftKey(quickClient.begin(`private:${value.id}`, value.id, defaults));
                navigate({ kind: "create-conversation", agentId: value.id });
              } else navigate({ kind: "agent-configuration", agentId: value.id });
            })().catch((failure) => {
              if (!current()) return;
              setNavigationError(errorMessage(failure, "Agent 已创建，读取后续状态失败，请核对。"));
              navigate({ kind: "agent-configuration", agentId: value.id });
            });
          }}
        />
      ) : mode === "create-conversation" && quickDraftKey ? (
        <QuickConversation
          draftKey={quickDraftKey}
          snapshot={snapshot}
          ready={ready}
          onCancel={() => page("welcome")}
          onCreated={(value) => {
            if (!currentNavigation()) return;
            openConversation(value);
            void refresh();
          }}
          onConfigure={(id) => {
            navigate({ kind: "agent-configuration", ...context, agentId: id });
          }}
          onReloadDefaults={async () => {
            await preferencesClient.refresh();
            return preferencesClient.getState().value;
          }}
        />
      ) : mode === "conversation" && conversation && agent ? (
        <ConversationRoute shell={shell} bridge={bridge} />
      ) : (
        <WelcomeRoute shell={shell} />
      )}
    </main>
  );
}
