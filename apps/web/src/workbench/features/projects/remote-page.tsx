import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Conversation, RemoteDirectorySelection } from "@cwb/runtime-core";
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
}: {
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
  const [archived, setArchived] = useState(false),
    [picker, setPicker] = useState<Picker>();
  const pickerRef = useRef<Picker | undefined>(undefined);
  pickerRef.current = picker;
  const handledRequest = useRef<number | undefined>(undefined);
  const stamp = JSON.stringify(workspace.snapshot.projects?.map((project) => [project.id, project.revision]));
  useEffect(() => client.start(false), [client]);
  useEffect(() => {
    client.observe(workspace.snapshot.projects ?? []);
  }, [client, stamp]);
  useEffect(() => {
    if (active && connected) void client.refresh();
  }, [client, active, connected, generation]);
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
      if (onStartConversation) {
        onStartConversation(project);
        return;
      }
      client.startConversation(project, agentId ?? workspace.snapshot.agents[0]?.id ?? "");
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
  const projectGroups = [
    ...new Set(state.projects.filter((value) => archived || !value.archived).map((value) => value.group ?? "未分组")),
  ];
  return (
    <section className="remote-projects" hidden={!active} aria-label="远端项目">
      {active && (
        <>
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
              <Button type="button" variant="ghost" disabled={!connected || busy} onClick={() => void client.refresh()}>
                刷新项目
              </Button>
              <Button type="button" variant="ghost" onClick={onClose}>
                返回远端会话
              </Button>
            </div>
          </header>
          {state.error && (
            <p role="alert" className="form-error">
              {state.error}
            </p>
          )}
          <nav aria-label="此设备项目" className="remote-project-navigation">
            <label className="project-archive-filter">
              <input type="checkbox" checked={archived} onChange={(event) => setArchived(event.target.checked)} />
              显示归档项目
            </label>
            {projectGroups.map((group) => (
              <div key={group}>
                <h3>{group}</h3>
                <div className="remote-project-buttons">
                  {state.projects
                    .filter((value) => (value.group ?? "未分组") === group && (archived || !value.archived))
                    .map((value) => (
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
              </div>
            ))}
          </nav>
          {mode === "editor" && draftKey ? (
            <ProjectEditor
              client={client}
              draftKey={draftKey}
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
                client.startConversation(project, agentId ?? workspace.snapshot.agents[0]?.id ?? "");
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
