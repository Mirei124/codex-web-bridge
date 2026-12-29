import { Dialog, DialogContent, DialogTitle } from "../../components/ui/dialog";
import { useEffect, useId, useRef, useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { NativeSessionDirectoryEntry, NativeSessionSource, Project } from "@cwb/runtime-core";
import { NativeSessionsClient } from "../../native-sessions-client";
import { randomId } from "../../random-id";
import { Button } from "../../components/ui/button";
import { ConnectionNotice, FormError } from "../../components/ui/status";
import { NativeSelect } from "../../components/ui/native-select";
import { Label } from "../../components/ui/label";
import { OpenNativeHistory } from "./history";
import { nativeOutput } from "./protocol";
import { nativeDirectoryChanged } from "./directory";
import { nativeTitle } from "./navigation";
import type { DevicesClient } from "../devices/client";

const message = (error: unknown) => (error instanceof Error ? error.message : "无法核对原生会话。");

export function NativeWorkspace({
  bridge,
  instanceId,
  restored = false,
  devices,
  deviceId,
  associationId,
  hostId,
  projectCatalog,
  localDirectory = false,
  active = true,
  dark = false,
  onTitle,
  onBack,
  onRemoved,
  deviceLabel,
}: {
  bridge: DesktopBridge;
  instanceId?: string;
  restored?: boolean;
  devices?: DevicesClient;
  deviceId: string;
  associationId: string;
  hostId?: string;
  localDirectory?: boolean;
  projectCatalog?: readonly Project[];
  active?: boolean;
  dark?: boolean;
  onTitle?(title: string): void;
  onRemoved?(): void;
  deviceLabel?: string;
  onBack(): void;
}) {
  const [client, setClient] = useState<NativeSessionsClient>();
  const [restoredInstance, setRestoredInstance] = useState<string>();
  const expectedInstance = restored ? (restoredInstance ?? instanceId) : instanceId;
  const [entry, setEntry] = useState<NativeSessionDirectoryEntry>();
  const [archived, setArchived] = useState(false);
  const [projects, setProjects] = useState<readonly Project[]>();
  const [projectError, setProjectError] = useState("");
  const [projectRead, setProjectRead] = useState(0);
  const [problem, setProblem] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (restored && hostId && devices && !expectedInstance)
      void devices.inspect(hostId, { stateOnly: true }).catch(() => {});
  }, [devices, expectedInstance, hostId, restored]);
  useEffect(() => {
    if (entry && !client) onTitle?.(nativeTitle(entry));
  }, [client, entry, onTitle]);
  useEffect(() => {
    if (restored && !expectedInstance) return;
    let live = true;
    const next = new NativeSessionsClient(bridge, hostId);
    setProblem("");
    void (async () => {
      const result = await next.connect(expectedInstance);
      const identity = next.identity();
      if (!identity) {
        if (hostId && !restored) {
          const offline = await next.directory(expectedInstance);
          if (live && "operation" in offline && offline.operation === "offlineAssociations") {
            const saved = offline.value.entries.find((row) => row.id === associationId && row.deviceId === deviceId);
            if (saved) setEntry(saved);
          }
        }
        throw Error("message" in result ? result.message : "执行设备未连接。");
      }
      if (identity.deviceId !== deviceId) throw Error("执行设备身份已变化。");
      if (restored && identity.instanceId !== expectedInstance) throw Error("执行设备实例已变化。");
      const data = await nativeOutput(next, {}, "directory").catch(() => nativeOutput(next, {}, "associations"));
      const same = (candidate: NativeSessionDirectoryEntry) =>
        candidate.id === associationId && candidate.deviceId === deviceId;
      const hidden = data.entries.some(same)
        ? undefined
        : await nativeOutput(next, { archived: true }, "directory").catch(() => undefined);
      const row = data.entries.find(same) ?? hidden?.entries.find(same);
      if (live) setArchived(!!hidden?.entries.some(same));
      if (!row) throw Error("原生会话关联已不存在。");
      if (!live) return;
      if (restored) setRestoredInstance(identity.instanceId);
      setEntry(row);
      setClient(next);
    })().catch((error) => {
      if (live) setProblem(message(error));
    });
    return () => {
      live = false;
      next.dispose();
    };
  }, [associationId, bridge, deviceId, hostId, expectedInstance, restored, retry]);
  useEffect(() => {
    if (!client || projectCatalog) return;
    const identity = client.identity();
    if (!identity) return;
    let current = true;
    setProjectError("");
    const available = hostId ? bridge.remoteProjects({ hostId, instanceId: identity.instanceId }) : bridge.projects();
    void available.then(
      (values) => {
        if (current) setProjects(values);
      },
      () => {
        if (current) setProjectError("无法读取此设备的项目，请重试。");
      },
    );
    return () => {
      current = false;
    };
  }, [bridge, client, hostId, projectCatalog, projectRead]);
  if (!client || !entry)
    return (
      <section className="grid content-start gap-2 px-3 py-2" aria-label="原生会话">
        <Button type="button" size="sm" variant="outline" onClick={onBack}>
          返回原位置
        </Button>
        {entry && <h1>{nativeTitle(entry)}</h1>}
        {restored && !expectedInstance ? (
          <ConnectionNotice>原生会话尚未连接。原设备连接后会重新核对。</ConnectionNotice>
        ) : problem ? (
          <>
            <ConnectionNotice>{problem}</ConnectionNotice>
            <Button type="button" size="sm" variant="outline" onClick={() => setRetry((value) => value + 1)}>
              重新读取原生会话
            </Button>
          </>
        ) : (
          <p role="status">正在读取原生会话…</p>
        )}
      </section>
    );
  return (
    <NativeWorkspaceContent
      client={client}
      entry={entry}
      active={active}
      projects={projectCatalog ?? projects}
      projectError={projectError}
      canOpenDirectory={localDirectory && !hostId && !!bridge.openNativeSessionDirectory}
      retryProjects={() => setProjectRead((value) => value + 1)}
      bridge={bridge}
      dark={dark}
      onTitle={onTitle}
      onBack={onBack}
      onRemoved={onRemoved ?? onBack}
      deviceLabel={deviceLabel}
      archived={archived}
      onArchived={setArchived}
      onChanged={setEntry}
    />
  );
}

function NativeWorkspaceContent({
  client,
  entry,
  active,
  canOpenDirectory,
  projects,
  projectError,
  retryProjects,
  bridge,
  dark,
  onTitle,
  onBack,
  onRemoved,
  deviceLabel,
  archived,
  onArchived,
  onChanged,
}: {
  client: NativeSessionsClient;
  entry: NativeSessionDirectoryEntry;
  active: boolean;
  canOpenDirectory: boolean;
  projects?: readonly Project[];
  projectError: string;
  retryProjects(): void;
  bridge: DesktopBridge;
  dark: boolean;
  onTitle?(title: string): void;
  onBack(): void;
  onRemoved(): void;
  deviceLabel?: string;
  archived: boolean;
  onArchived(archived: boolean): void;
  onChanged(entry: NativeSessionDirectoryEntry): void;
}) {
  const [movingProject, setMovingProject] = useState(false);
  const label = useId();
  const [project, setProject] = useState<string>();
  const [pending, setPending] = useState<{ requestId: string; expectedRevision: number; projectId: string | null }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const source = useRef<NativeSessionSource>({
    deviceId: entry.deviceId,
    engine: entry.engine,
    environmentId: entry.environmentId,
  }).current;
  const target = useRef({ source, associationId: entry.id }).current;
  async function move(check: boolean) {
    if (locked.current) return;
    const ticket = pending ?? { requestId: randomId(), expectedRevision: entry.revision, projectId: project || null };
    locked.current = true;
    setBusy(true);
    setError("");
    let dispatched = false;
    try {
      if (check) {
        const connection = await client.connect();
        if (client.identity()?.deviceId !== entry.deviceId)
          throw Error("message" in connection ? connection.message : "设备身份已变化。");
      } else {
        await nativeOutput(client, target, "state");
        dispatched = true;
      }
      const receipt = check
        ? await nativeOutput(client, { source, requestId: ticket.requestId }, "associationReceipt")
        : await nativeOutput(client, { ...target, ...ticket }, "move");
      if (
        !receipt ||
        receipt.kind !== "move" ||
        receipt.associationId !== entry.id ||
        receipt.requestId !== ticket.requestId
      ) {
        setPending(ticket);
        setError("原项目移动尚未确认，请再次核对。");
        return;
      }
      const { entries } = await nativeOutput(client, { source }, "associations");
      const current = entries.find((row) => row.id === entry.id);
      if (!current || current.revision < receipt.revision) throw Error("项目移动已获回执，正在等待最新关联。");
      onChanged({ ...entry, ...current });
      setProject(undefined);
      setPending(undefined);
      setMovingProject(false);
      nativeDirectoryChanged(bridge);
    } catch (error) {
      const status = error && typeof error === "object" && "statusCode" in error ? error.statusCode : undefined;
      if (dispatched && !(typeof status === "number" && status >= 400 && status < 500)) setPending(ticket);
      if (status === 409) {
        const latest = await nativeOutput(client, { source }, "associations").catch(() => undefined);
        const current = latest?.entries.find((row) => row.id === entry.id);
        if (current) onChanged({ ...entry, ...current });
        nativeDirectoryChanged(bridge);
      }
      setError(message(error));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <OpenNativeHistory
        client={client}
        target={target}
        workspace={{ bridge, dark }}
        managed={{
          archived,
          title: entry.title,
          revision: entry.revision,
          deviceLabel,
          onRemoved,
          onMoveProject: () => setMovingProject(true),
          onOpenDirectory: canOpenDirectory ? () => bridge.openNativeSessionDirectory!(entry.id) : undefined,
          onChanged: (state) => {
            onArchived(state.archived);
            onChanged({ ...entry, title: state.title, revision: state.revision });
          },
        }}
        onTitle={onTitle}
        active={active}
        onBack={onBack}
        backLabel="返回原位置"
      />
      <Dialog open={movingProject} onOpenChange={setMovingProject}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>项目归属</DialogTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor={label}>项目归属</Label>
            <NativeSelect
              id={label}
              value={project ?? entry.projectId ?? ""}
              disabled={busy || !!pending || !projects}
              onChange={(event) => setProject(event.currentTarget.value)}
            >
              <option value="">不指定项目</option>
              {entry.projectId && !projects?.some((item) => item.id === entry.projectId) && (
                <option value={entry.projectId} disabled>
                  当前项目
                </option>
              )}
              {projects
                ?.filter((item) => !item.archived || item.id === entry.projectId)
                .map((item) => (
                  <option key={item.id} value={item.id} disabled={item.archived}>
                    {item.name}
                  </option>
                ))}
            </NativeSelect>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy || (!pending && (project === undefined || (project || null) === entry.projectId))}
              onClick={() => void move(!!pending)}
            >
              {pending ? "核对项目归属" : "保存项目归属"}
            </Button>
            {projectError && (
              <>
                <FormError>{projectError}</FormError>
                <Button type="button" variant="outline" size="sm" onClick={retryProjects}>
                  重新读取项目
                </Button>
              </>
            )}
            {!projects && !projectError && <span role="status">正在读取项目…</span>}
            {error && <FormError>{error}</FormError>}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
