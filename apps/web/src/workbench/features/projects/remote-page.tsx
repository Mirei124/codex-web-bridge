import { BackButton } from "../../components/back-button";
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
    <section className="remote-projects" hidden={!active} aria-label="远端项目">
      {active && (
        <>
          {mode !== "editor" && mode !== "conversation" && <BackButton label="返回远端会话" onBack={onClose} />}
          <header className="remote-projects-heading">
            <div>
              <h2>{deviceLabel}的项目</h2>
              <p className="muted">项目和工作目录保存在此执行设备。</p>
            </div>
            <div className="device-actions">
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
            </div>
          </header>
          {state.error && (
            <p role="alert" className="form-error">
              {state.error}
            </p>
          )}
          <nav aria-label="此设备项目" className="remote-project-navigation">
            <label htmlFor={`${prefix}-project-search`}>查找此设备的项目</label>
            <Input
              id={`${prefix}-project-search`}
              type="search"
              value={navigation.filters.search}
              onChange={(event) => navigation.updateFilters({ search: event.target.value })}
            />
            <NavigationFilterBar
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
              {...navigation}
              agents={[]}
              projects={state.projects}
              scopeLabel={deviceLabel}
              scope="projects"
            />
            {!connected && <p role="status">设备未连接，以下为此前读取的项目。</p>}
            {state.loading && <p role="status">正在读取此设备项目…</p>}
            {!state.loading && !state.error && catalogRead !== navigationScope && (
              <p role="status">尚未读取此设备项目。</p>
            )}
            {!state.loading && !state.error && catalogRead === navigationScope && lists.projects.length === 0 && (
              <p>{state.projects.length === 0 ? "此设备尚无项目。" : "没有符合筛选的项目。"}</p>
            )}
            {project && !lists.projects.some((value) => value.id === project.id) && (
              <p role="status">当前项目被筛选隐藏，已打开页面保持不变。</p>
            )}
            {lists.projectGroups.map((group) => (
              <section key={group.key}>
                <h3>{group.name === undefined ? "无分组标签" : `分组：${group.name}`}</h3>
                <div className="remote-project-buttons">
                  {group.projects.map((value) => (
                    <Button
                      key={value.id}
                      type="button"
                      variant={selected === value.id ? "secondary" : "ghost"}

                      aria-pressed={selected === value.id}
                      onClick={() => {
                        setSelected(value.id);
                        setMode("page");
                      }}
                    >
                      {value.name}
                      {value.archived ? " · 已归档" : ""}
                    </Button>
                  ))}
                </div>
              </section>
            ))}
            <details className="unassigned-project-group" open>
              <summary>未指定项目</summary>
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
              <div className="remote-project-buttons">
                {unassigned.map((value) => (
                  <Button key={value.id} type="button" variant="ghost" onClick={() => onConversation(value)}>
                    {value.title ?? "会话"}
                    <ConversationStatusLabels {...conversationStatus(value, pendingIds)} />
                  </Button>
                ))}
              </div>
              {!unassigned.length && <p className="nav-empty">还没有未指定项目的会话</p>}
            </details>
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
            <div className="remote-empty">
              <h3>整理此设备的项目</h3>
              <p>选择一个项目，或选择远端目录创建项目。已有无项目会话保持不变。</p>
            </div>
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
