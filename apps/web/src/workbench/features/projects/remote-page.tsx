import { NativeEntryContext } from "../native-sessions/entry";
import { useContext } from "react";
import { filterNativeEntries, NativeNavigationRow } from "../native-sessions/navigation";
import type { NativeSessionDirectoryEntry } from "@cwb/runtime-core";
import { Folder } from "lucide-react";
import { AgentAvatar } from "../agent-profile";
import { NavigationRow } from "../../navigation/row";
import { Label } from "../../components/ui/label";
import { FieldDescription } from "../../components/ui/field-description";
import { FormError, EmptyState } from "../../components/ui/status";
import { ConfirmationDisclosure, ConfirmationSummary } from "../../components/ui/confirmation";
import { PanelHeader } from "../../components/ui/panel";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Conversation, RemoteDirectorySelection } from "@cwb/runtime-core";
import { Input } from "../../components/ui/input";
import { NavigationFilterBar } from "../../navigation/filter-bar";
import { NavigationFilterSummary } from "../../navigation/filter-summary";
import {
  ConversationStatusLabels,
  conversationStatus,
  pendingConversationIds,
  recentConversations,
} from "../../navigation/conversation-status";
import { deriveNavigationLists } from "../../navigation/filters";
import { useNavigationFilters } from "../../navigation/use-filters";
import { Button } from "../../components/ui/button";
import { DirectoryPicker } from "../devices/directory-picker";
import type { DevicesClient, DeviceWorkspace } from "../devices/client";
import { ProjectEditor, ProjectPage, ProjectConversationForm } from "./page";
import { RemoteProjectsAdapter } from "./remote";
interface Picker {
  generation: number;
  resolve(path?: string): void;
  reject(error: unknown): void;
}
export interface ProjectRequest {
  projectId?: string;
  newConversation?: boolean;
  nonce: number;
}
export function RemoteProjects({
  nativeConversations = [],
  onNativeConversation,
  devices,
  workspace,
  connected,
  generation,
  active,
  writable,
  busy,
  deviceLabel,
  requested,
  agentId,
  onConversation,
  onClose,
  onPicking,
  onStartConversation,
  onStartUnassignedConversation,
  onOpenKnowledge,
  canResumeDraft,
  preparePresentation,
}: {
  preparePresentation?: () => Promise<() => void>;
  nativeConversations?: readonly NativeSessionDirectoryEntry[];
  onNativeConversation?(entry: NativeSessionDirectoryEntry): void;
  canResumeDraft?: (projectId: string) => boolean;
  onOpenKnowledge?(id: string): void;
  onStartUnassignedConversation?: () => void;
  onStartConversation?: (project: import("@cwb/runtime-core").Project) => void;
  devices: DevicesClient;
  workspace: DeviceWorkspace;
  connected: boolean;
  generation: number;
  active: boolean;
  writable: boolean;
  busy: boolean;
  deviceLabel: string;
  requested?: ProjectRequest;
  agentId?: string;
  onConversation(conversation: Conversation): void;
  onClose(): void;
  onPicking(value: boolean): void;
}) {
  const nativeEntry = useContext(NativeEntryContext);
  const adapter = useMemo(
    () => new RemoteProjectsAdapter(devices, workspace.target),
    [devices, workspace.target.hostId, workspace.target.instanceId],
  );
  adapter.connection(connected, generation);
  const client = adapter.projects,
    state = useSyncExternalStore(client.subscribe, client.getState),
    prefix = useId();
  const [selected, setSelected] = useState<string>(),
    [mode, setMode] = useState<"list" | "page" | "editor" | "conversation">("list"),
    [draftKey, setDraftKey] = useState<string>();
  const [picker, setPicker] = useState<Picker>();
  const navigationScope = JSON.stringify([workspace.target.hostId, workspace.target.instanceId, generation]);
  const navigation = useNavigationFilters(navigationScope);
  const nativeRows = filterNativeEntries(nativeConversations, navigation.filters);
  const [catalogRead, setCatalogRead] = useState<string>();
  const readScope = useRef<string | undefined>(navigationScope);
  readScope.current = navigationScope;
  useEffect(
    () => () => {
      readScope.current = undefined;
    },
    [],
  );
  const refreshCatalog = useCallback(async () => {
    await client.refresh();
    if (readScope.current === navigationScope && !client.getState().error) setCatalogRead(navigationScope);
  }, [client, navigationScope]);

  const pickerRef = useRef<Picker | undefined>(undefined);
  pickerRef.current = picker;
  const handledRequest = useRef<number | undefined>(undefined);
  const stamp = JSON.stringify(workspace.snapshot.projects?.map((project) => [project.id, project.revision]));
  useEffect(() => client.start(false), [client]);
  useEffect(() => {
    client.observe(workspace.snapshot.projects ?? []);
  }, [client, stamp]);
  useEffect(() => {
    if (active && connected) void refreshCatalog();
  }, [active, connected, refreshCatalog]);
  useEffect(() => {
    onPicking(!!picker);
    return () => onPicking(false);
  }, [picker, onPicking]);
  const closePicker = () => {
    const pending = pickerRef.current;
    pickerRef.current = undefined;
    setPicker(undefined);
    pending?.resolve();
  };
  useEffect(() => {
    if (!active || !connected || (picker && picker.generation !== generation)) closePicker();
  }, [active, connected, generation]);
  useEffect(
    () => () => {
      pickerRef.current?.resolve();
    },
    [adapter],
  );
  const project = state.projects.find((value) => value.id === selected);
  useEffect(() => {
    if (!active || !requested || handledRequest.current === requested.nonce) return;
    if (requested.projectId && !state.projects.some((value) => value.id === requested.projectId)) return;
    handledRequest.current = requested.nonce;
    setSelected(requested.projectId);
    if (requested.newConversation && requested.projectId) {
      const project = state.projects.find((value) => value.id === requested.projectId)!;
      if (project.archived && !canResumeDraft?.(project.id)) {
        setMode("page");
        return;
      }
      if (onStartConversation) {
        setMode("page");
        onStartConversation(project);
        return;
      }
      client.startConversation(project, project.defaultAgentId ?? agentId ?? workspace.snapshot.agents[0]?.id ?? "");
      setMode("conversation");
    } else setMode(requested.projectId ? "page" : "list");
  }, [active, requested, state.projects, client, agentId, workspace.snapshot.agents]);
  const ready = connected && writable && workspace.snapshot.healthy && !workspace.snapshot.closing && !busy;
  const pickerBridge = {
    chooseDirectory: () =>
      new Promise<string | undefined>((resolve, reject) => {
        if (!ready || pickerRef.current) {
          reject(Error("请先连接当前设备，再选择目录。"));
          return;
        }
        const next = { generation, resolve, reject };
        pickerRef.current = next;
        setPicker(next);
      }),
  };
  const lists = deriveNavigationLists({ projects: state.projects, connected }, navigation.filters);
  const unassigned = recentConversations(
    workspace.snapshot.conversations.filter((value) => !value.purpose && !value.projectId),
  );
  const pendingIds = pendingConversationIds(
    workspace.snapshot.pending,
    workspace.snapshot.executions,
    workspace.snapshot.browserTakeoverRequests,
  );

  return (
    <section className={active ? "grid min-w-0 grid-cols-1 gap-3" : "hidden"} hidden={!active} aria-label="远端项目">
      {active && (
        <>
          <PanelHeader
            back={mode !== "editor" && mode !== "conversation" ? { label: "返回远端会话", onBack: onClose } : undefined}
            actions={
              <>
                <Button
                  type="button"
                  variant="outline"

                  disabled={!ready}
                  onClick={() => {
                    setDraftKey(client.createDraft());
                    setMode("editor");
                  }}
                >
                  新建远端项目
                </Button>
                <Button
                  type="button"
                  variant="ghost"

                  disabled={!connected || busy}
                  onClick={() => void refreshCatalog()}
                >
                  刷新项目
                </Button>
              </>
            }
          >
            <h2>{deviceLabel}的项目</h2>
            <FieldDescription>项目和工作目录保存在此执行设备。</FieldDescription>
          </PanelHeader>
          {state.error && <FormError>{state.error}</FormError>}
          <nav aria-label="此设备项目" className="grid min-w-0 grid-cols-1 gap-2">
            <Label htmlFor={`${prefix}-project-search`}>查找此设备的项目</Label>
            <Input
              id={`${prefix}-project-search`}
              type="search"
              value={navigation.filters.search}
              onChange={(event) => navigation.updateFilters({ search: event.target.value })}
            />
            <NavigationFilterBar
              triggerId={`${prefix}-navigation-filter`}
              key={navigationScope}
              active={active}
              scope="projects"
              {...navigation}
              agents={[]}
              projects={state.projects}
              preparePresentation={
                preparePresentation ?? (() => Promise.reject(Error("无法取得网页展示控制，请从工作台打开筛选。")))
              }
            />
            <NavigationFilterSummary
              triggerId={`${prefix}-navigation-filter`}
              {...navigation}
              agents={[]}
              projects={state.projects}
              scopeLabel={deviceLabel}
              scope="projects"
            />
            {!connected && <FieldDescription role="status">设备未连接，以下为此前读取的项目。</FieldDescription>}
            {state.loading && <FieldDescription role="status">正在读取此设备项目…</FieldDescription>}
            {!state.loading && !state.error && catalogRead !== navigationScope && (
              <FieldDescription role="status">尚未读取此设备项目。</FieldDescription>
            )}
            {!state.loading && !state.error && catalogRead === navigationScope && lists.projects.length === 0 && (
              <FieldDescription>
                {state.projects.length === 0 ? "此设备尚无项目。" : "没有符合筛选的项目。"}
              </FieldDescription>
            )}
            {project && !lists.projects.some((value) => value.id === project.id) && (
              <FieldDescription role="status">当前项目被筛选隐藏，已打开页面保持不变。</FieldDescription>
            )}
            <div className="grid min-w-0 grid-cols-1 gap-2 max-h-64 overflow-y-auto p-1">
              {lists.projectGroups.map((group) => (
                <section key={group.key}>
                  <FieldDescription role="heading" aria-level={3}>
                    {group.name === undefined ? "无分组标签" : `分组：${group.name}`}
                  </FieldDescription>
                  <div className="grid min-w-0 grid-cols-1 gap-1">
                    {group.projects.map((value) => (
                      <NavigationRow
                        key={value.id}
                        icon={<Folder aria-hidden className="size-4 shrink-0" />}
                        primary={value.name + (value.archived ? " · 已归档" : "")}
                        aria-pressed={selected === value.id}
                        data-selected={selected === value.id}
                        onClick={() => {
                          setSelected(value.id);
                          setMode("page");
                        }}
                      />
                    ))}
                  </div>
                </section>
              ))}
              <ConfirmationDisclosure open>
                <ConfirmationSummary>未指定项目</ConfirmationSummary>
                <div className="grid min-w-0 grid-cols-1 gap-1 p-2">
                  {onStartUnassignedConversation && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={!ready || !workspace.snapshot.agents.some((agent) => !agent.archived)}
                      onClick={onStartUnassignedConversation}
                    >
                      新建普通会话
                    </Button>
                  )}
                  <div className="grid min-w-0 grid-cols-1 gap-1">
                    {unassigned.map((value) => (
                      <NavigationRow
                        key={value.id}
                        icon={
                          <AgentAvatar
                            size="small"
                            agent={
                              workspace.snapshot.agents.find((agent) => agent.id === value.agentId) ?? {
                                name: value.agentId,
                              }
                            }
                          />
                        }
                        primary={value.title ?? "会话"}
                        badges={<ConversationStatusLabels {...conversationStatus(value, pendingIds)} />}
                        onClick={() => onConversation(value)}
                      />
                    ))}
                  </div>
                  {onNativeConversation &&
                    nativeRows
                      .filter((entry) => !entry.projectId)
                      .map((entry) => (
                        <NativeNavigationRow key={entry.id} entry={entry} onOpen={onNativeConversation} />
                      ))}
                  {!unassigned.length && !nativeRows.some((entry) => !entry.projectId) && (
                    <FieldDescription>还没有未指定项目的会话</FieldDescription>
                  )}
                </div>
              </ConfirmationDisclosure>
            </div>
          </nav>
          {mode === "editor" && draftKey ? (
            <ProjectEditor
              client={client}
              draftKey={draftKey}
              backLabel={project ? "返回项目" : "返回项目列表"}
              agents={workspace.snapshot.agents}
              bridge={pickerBridge}
              ready={ready}
              deviceLabel={deviceLabel}
              headingLevel={2}
              idPrefix={`${prefix}-project`}
              onSaved={(value) => {
                setSelected(value.id);
                setMode("page");
              }}
              onCancel={() => setMode(project ? "page" : "list")}
            />
          ) : mode === "conversation" && project ? (
            <ProjectConversationForm
              client={client}
              project={project}
              agents={workspace.snapshot.agents}
              bridge={pickerBridge}
              ready={ready}
              headingLevel={2}
              idPrefix={`${prefix}-conversation`}
              onCreated={onConversation}
              onCancel={() => setMode("page")}
            />
          ) : mode === "page" && project ? (
            <ProjectPage
              nativeConversations={nativeRows.filter((entry) => entry.projectId === project.id)}
              onNativeConversation={onNativeConversation}
              client={client}
              project={project}
              agents={workspace.snapshot.agents}
              knowledge={
                onOpenKnowledge
                  ? {
                      read: (offset) =>
                        devices.bridge.remoteKnowledgeList({
                          ...workspace.target,
                          scope: "project",
                          scopeId: project.id,
                          offset,
                          limit: 20,
                        }),
                      open: onOpenKnowledge,
                    }
                  : undefined
              }
              pending={workspace.snapshot.pending}
              executions={workspace.snapshot.executions}
              takeovers={workspace.snapshot.browserTakeoverRequests}
              canResumeDraft={canResumeDraft?.(project.id)}
              conversations={workspace.snapshot.conversations.filter(
                (value) => !value.purpose && value.projectId === project.id,
              )}
              ready={ready}
              deviceLabel={deviceLabel}
              headingLevel={2}
              onEdit={() => {
                setDraftKey(client.editDraft(project));
                setMode("editor");
              }}
              onNewNativeConversation={() =>
                nativeEntry?.launch({ kind: "start", hostId: workspace.target.hostId, project })
              }
              onNewConversation={() => {
                if (onStartConversation) {
                  onStartConversation(project);
                  return;
                }
                client.startConversation(
                  project,
                  project.defaultAgentId ?? agentId ?? workspace.snapshot.agents[0]?.id ?? "",
                );
                setMode("conversation");
              }}
              onConversation={onConversation}
            />
          ) : (
            <EmptyState title={<h3>整理此设备的项目</h3>}>
              选择一个项目，或选择远端目录创建项目。已有无项目会话保持不变。
            </EmptyState>
          )}
          {picker && connected && (
            <DirectoryPicker
              client={devices}
              target={workspace.target}
              onClose={closePicker}
              onSelect={(value: RemoteDirectorySelection) => {
                const pending = pickerRef.current;
                if (!pending) return;
                pickerRef.current = undefined;
                setPicker(undefined);
                try {
                  pending.resolve(adapter.select(value, pending.generation));
                } catch (error) {
                  pending.reject(error);
                }
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
