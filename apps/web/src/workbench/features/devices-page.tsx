import { ConnectionNotice, FormError, ListStatus } from "../components/ui/status";
import { DetailPane, DetailSplit, DetailTableRegion, useDetailNavigation } from "../components/ui/detail-split";
import { PanelHeader } from "../components/ui/panel";
import { IconButton } from "../components/ui/icon-button";
import { RefreshCw, X } from "lucide-react";
import "./devices/layout.css";
import { DeviceHistory } from "./devices/device-history";
import { DeviceLifecycleDialog, type DeviceDecision } from "./devices/lifecycle-dialog";
import type { RemoteHost, ServerInstallReceipt } from "@cwb/runtime-core";
import type { AgentDetailLeaveRef } from "./agent-detail-leave";
import type { ExecutionPreferencesSources } from "./execution-preferences/sources";
import { useWorkbenchClients } from "../clients-context";
import { ServerInstallPage, type WorkerInstallSettings } from "./devices/install-page";
import { randomId } from "../random-id";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { DesktopBridge, DesktopState } from "@cwb/desktop-contracts";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { errorMessage } from "../client";
import { DevicesClient, knownRejection } from "./devices/client";
import { EnginePrograms } from "./engine-configurations/diagnostics";
import { DirectWorkerForm } from "./devices/direct-form";
import { HostForm } from "./devices/host-form";
import { RemoteWorkspace } from "./devices/workspace";
const ignorePause = (_value: boolean) => {};
const phases = {
  disconnected: "未连接",
  connecting: "正在连接",
  connected: "已连接",
  unknown: "需要核对",
  stopped: "已停止",
};
const sshPhases = { connected: "已连接", disconnected: "未连接", unconfigured: "未配置", unknown: "待核对" };
const outcomes = { sending: "正在提交", accepted: "已确认", rejected: "未接受", unknown: "结果未确认" };
export function DevicesPage({
  client,
  active,
  desktop,
  onLocal,
  onProgramsChanged,
  requested,
  onSelectHost,
  onAgentDevice,
  leaveRegistration,
  onSelectConversation,
  onOpenGroup,
  preparePresentation,
  executionPreferencesSources,
  dark = false,
}: {
  dark?: boolean;
  preparePresentation?: () => Promise<() => void>;
  executionPreferencesSources?: ExecutionPreferencesSources;
  client: DevicesClient;
  active: boolean;
  desktop: DesktopState;
  onLocal: () => void;
  onProgramsChanged?: () => void;
  leaveRegistration?: AgentDetailLeaveRef;
  onSelectHost?: (hostId: string) => void;
  onAgentDevice?: (hostId?: string) => void;
  onOpenGroup?: (groupId: string) => void;
  onSelectConversation?: (hostId: string, conversationId?: string) => void;
  requested?: {
    hostId: string;
    conversationId?: string;
    agentId?: string;
    projectId?: string;
    cronRunId?: string;
    documentId?: string;
    instanceId?: string;
    groupName?: string;
    groupId?: string;
    nonce: number;
    openWorkspace?: boolean;
    view?: "projects" | "agent-settings" | "conversation";
  };
}) {
  const viewGeneration = useRef(0);
  const releaseCover = useRef<() => void>(undefined);
  const [sources, setSources] = useState<Awaited<ReturnType<DesktopBridge["remoteDeviceHistory"]>>["sources"]>([]);
  const [history, setHistory] = useState<Awaited<ReturnType<DesktopBridge["remoteDeviceHistory"]>>>();
  const [decision, setDecision] = useState<DeviceDecision>();
  const [decisionBusy, setDecisionBusy] = useState(false);
  const closeDecision = () => {
    releaseCover.current?.();
    releaseCover.current = undefined;
    setDecision(undefined);
  };
  const showDecision = async (value: DeviceDecision, current: () => boolean) => {
    const release = await preparePresentation?.();
    if (!current()) {
      release?.();
      return;
    }
    releaseCover.current?.();
    releaseCover.current = release;
    setDecision(value);
  };
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const [selected, setSelected] = useState<string>();
  const [detailClosed, setDetailClosed] = useState(false);
  const detailNavigation = useDetailNavigation();
  const deviceSearchRef = useRef<HTMLInputElement>(null);
  const [deviceSearch, setDeviceSearch] = useState("");
  const [installing, setInstalling] = useState(false);
  const [installed, setInstalled] = useState<ServerInstallReceipt>();
  const [installSettings, setInstallSettings] = useState<WorkerInstallSettings>();
  const [attaching, setAttaching] = useState<RemoteHost>();
  const [businessDraft, setBusinessDraft] = useState<{ hostId: string; address: string }>();
  const [register, setRegister] = useState<false | "direct" | "ssh">(false),
    [workspaceOpen, setWorkspaceOpen] = useState(false);
  const previousRequestedView = useRef(requested?.view);
  const [readingWorkspace, setReadingWorkspace] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>(),
    [notice, setNotice] = useState<string>();
  const [paused, setPaused] = useState(false);
  const pausePoll = useCallback((value: boolean) => setPaused(value), []);
  const host = state.hosts.find((value) => value.id === selected);
  const ssh = host?.kind === "direct" ? host.ssh : host;
  const remote = selected ? state.states[selected] : undefined;
  const archived = sources.find((source) => source.hostId === selected && source.removedAt);
  const workspace = selected ? state.workspaces[selected] : undefined;
  const connected =
    remote?.phase === "connected" && !!remote.runtime && workspace?.target.instanceId === remote.runtime.instanceId;
  const online =
    !!desktop.instanceId &&
    ((desktop.status === "ready" && desktop.serviceOnline !== false) || desktop.serviceOnline === true);
  const writable = !!desktop.instanceId && desktop.status === "ready" && !desktop.remoteRecoveryOnly;
  const busy = !!(selected && state.busy[selected]);
  // A standalone/resident child may run its effects before the session owner.
  // Initialize from the actual desktop identity before inventory/inspection IO.
  useEffect(() => {
    client.connectPrimary(desktop);
  }, [client, desktop]);
  useEffect(() => {
    if (active && (online || desktop.instanceId) && requested) {
      if (previousRequestedView.current === "agent-settings" && !requested.openWorkspace) setWorkspaceOpen(false);
      previousRequestedView.current = requested.view;
      setSelected(requested.hostId);
      setDetailClosed(false);
      setRegister(false);
      setInstalling(false);
      if (requested.instanceId) {
        const value = client.getSnapshot();
        const cached = value.workspaces[requested.hostId];
        const observedInstance = value.states[requested.hostId]?.runtime?.instanceId;
        setWorkspaceOpen(
          cached?.target.instanceId === requested.instanceId &&
            (!observedInstance || observedInstance === requested.instanceId),
        );
      }
    }
  }, [active, client, desktop.instanceId, online, requested]);
  useEffect(() => {
    if (active && online && client.sources.ownerAvailable) void client.inventory();
  }, [client, active, online, desktop.instanceId, desktop.serviceOnline]);
  useEffect(() => {
    if (!active || !online || !client.sources.ownerAvailable) return;
    let live = true;
    void client.bridge
      .remoteDeviceHistory({})
      .then((value) => {
        if (live) setSources(value.sources);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [active, online, client, desktop.instanceId]);
  useEffect(() => {
    setHistory((prior) => (prior?.sources[0]?.hostId === selected ? prior : undefined));
    if (!active || !online || !selected) return;
    let live = true;
    void client.bridge
      .remoteDeviceHistory({ hostId: selected, instanceId: requested?.instanceId })
      .then((value) => {
        if (live) setHistory(value);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [active, online, selected, requested?.instanceId, remote?.phase, desktop.instanceId, client]);
  useEffect(() => {
    if (!active || !online || !selected || archived || !client.sources.ownerAvailable) return;
    let live = true;
    void client
      .inspect(selected)
      .then(async (remote) => {
        if (!live || requested?.hostId !== selected || requested.openWorkspace === false) return;
        if (requested.instanceId) {
          const observed = remote?.runtime?.instanceId;
          if (observed && observed !== requested.instanceId) {
            setWorkspaceOpen(false);
            setNotice("设备实例已变化，请核对目标后再打开记录。");
            return;
          }
          const cached = client.getSnapshot().workspaces[selected];
          if (
            cached?.target.instanceId === requested.instanceId &&
            (!cached.overviewOnly || remote?.phase !== "connected")
          ) {
            setWorkspaceOpen(true);
            return;
          }
        }
        if (remote?.phase === "connected" && remote.runtime) {
          await client.refresh({ hostId: selected, instanceId: remote.runtime.instanceId });
          if (live) setWorkspaceOpen(true);
        } else {
          setWorkspaceOpen(false);
          setNotice(
            requested.view === "agent-settings"
              ? "请先显式连接此执行设备，再管理 Agent。"
              : requested.view === "projects"
                ? "请先显式连接此执行设备，再查看项目。"
                : "请先显式连接此执行设备，再处理群成员执行与授权。",
          );
        }
      })
      .catch((failure) => {
        if (live) setError(errorMessage(failure, "设备操作未完成，请核对连接与记录。"));
      });
    return () => {
      live = false;
    };
  }, [client, selected, active, online, requested, archived, desktop.instanceId, desktop.serviceOnline]);
  useEffect(() => {
    if (!active || !workspaceOpen || !connected || !workspace || paused || !writable) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        await client.refresh(workspace.target);
      } catch {
        /* Explicit reconnect only. */
      } finally {
        if (live) timer = setTimeout(() => void poll(), 1200);
      }
    };
    timer = setTimeout(() => void poll(), 1200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, active, workspaceOpen, connected, workspace?.target.instanceId, selected, paused, writable]);
  useEffect(() => {
    viewGeneration.current++;
    if (!active) setPassword("");
  }, [active, selected, desktop.instanceId]);
  useEffect(() => {
    closeDecision();
    return () => releaseCover.current?.();
  }, [active, desktop.instanceId, selected]);
  useEffect(() => {
    setSources([]);
    setHistory(undefined);
  }, [desktop.instanceId]);
  const allowLeave = () => !workspaceOpen || (leaveRegistration?.current?.() ?? true);
  const choose = (id: string, trigger?: HTMLElement) => {
    if (!allowLeave()) return;
    detailNavigation.open(trigger);
    viewGeneration.current++;
    closeDecision();
    setSelected(id);
    setDetailClosed(false);
    onSelectHost?.(id);
    setRegister(false);
    setInstalling(false);
    setWorkspaceOpen(false);
    setReadingWorkspace(false);
    setPassword("");
    setError(undefined);
    setNotice(undefined);
  };
  const act = async (action: (current: () => boolean) => Promise<void>) => {
    const generation = viewGeneration.current;
    const current = () => generation === viewGeneration.current;
    setError(undefined);
    setNotice(undefined);
    try {
      await action(current);
    } catch (failure) {
      if (current())
        setError(
          knownRejection(failure)
            ? errorMessage(failure, "设备操作未完成，请核对连接与记录。")
            : "操作结果或连接状态未确认。请显式重新连接并核对，不会自动重试。",
        );
      if (selected) await client.inspect(selected).catch(() => {});
    }
  };
  const lifecycle = async (current: () => boolean, instanceId?: string) => {
    if (!host) return;
    const operationId = randomId();
    const review = instanceId ? { kind: "review" as const, hostId: host.id, instanceId, operationId } : undefined;
    const input = { hostId: host.id, operationId, expectedRevision: host.revision, ...(password ? { password } : {}) };
    try {
      const result = await client.run(host.id, () =>
        instanceId ? client.bridge.stopRemoteHost({ ...input, instanceId }) : client.bridge.startRemoteHost(input),
      );
      client.setState(result.state);
      if (review && ["unknown", "sending"].includes(result.operation.state)) {
        if (current()) setDecision(review);
        await client.inspect(host.id).catch(() => {});
        return;
      }
      if (result.operation.state !== "accepted")
        throw Object.assign(Error(result.operation.error ?? "生命周期操作被拒绝。"), { statusCode: 409 });
      if (current()) {
        closeDecision();
        setNotice(instanceId ? "已确认远端服务停止。" : "远端已启动。请点击连接工作区。");
      }
      await client.inspect(host.id).catch(() => {});
    } catch (failure) {
      if (!review || knownRejection(failure)) throw failure;
      if (current()) setDecision(review);
      await client.inspect(host.id).catch(() => {});
    }
  };
  const verifySsh = async (current: () => boolean, confirmInstanceId?: string) => {
    if (!host || !ssh) return;
    setReadingWorkspace(true);
    try {
      const result = await client.connect(
        host.id,
        password || undefined,
        businessDraft?.hostId === host.id ? businessDraft.address : (ssh.businessOrigin ?? ssh.apiOrigin),
        confirmInstanceId,
      );
      await client.inventory();
      if (!current()) return;
      setPassword("");
      if (result.phase === "connected") setWorkspaceOpen(true);
      else setNotice("已核对设备状态，服务尚未运行。连接不会自动启动服务。");
    } finally {
      if (current()) setReadingWorkspace(false);
    }
  };
  const decide = () => {
    if (!decision || decisionBusy) return;
    setDecisionBusy(true);
    void act(async (current) => {
      if (decision.kind === "stop") await lifecycle(current, decision.preview.instanceId);
      if (decision.kind === "review") {
        const { hostId, instanceId, operationId } = decision;
        const result = await client.run(hostId, () =>
          client.bridge.reviewRemoteStop({
            hostId,
            instanceId,
            operationId,
            ...(password ? { password } : {}),
          }),
        );
        if (current()) setDecision({ ...decision, result });
      }
      if (decision.kind === "remove") {
        const hostId = decision.hostId;
        await client.run(hostId, () => client.bridge.removeRemoteRegistration(hostId));
        client.setState({ hostId, phase: "disconnected" });
        await client.inventory();
        const [index, prior] = await Promise.all([
          client.bridge.remoteDeviceHistory({}),
          client.bridge.remoteDeviceHistory({ hostId }),
        ]);
        if (current()) {
          setSources(index.sources);
          setWorkspaceOpen(false);
          setHistory(prior);
          closeDecision();
        }
      }
    }).finally(() => setDecisionBusy(false));
  };
  const needle = deviceSearch.trim().toLocaleLowerCase();
  const visibleHosts = state.hosts.filter((value) =>
    `${value.name} ${value.apiOrigin} ${value.kind === "direct" ? "" : value.hostname}`
      .toLocaleLowerCase()
      .includes(needle),
  );
  return (
    <section className="devices-page overflow-y-auto" hidden={!active} aria-labelledby="devices-heading">
      <PanelHeader
        actions={
          <IconButton
            icon={<RefreshCw />}
            label="刷新设备状态"
            disabled={!online}
            onClick={() =>
              void act(async () => {
                await client.inventory();
                if (selected) await client.inspect(selected);
              })
            }
          />
        }
      >
        <h1 id="devices-heading">设备</h1>
        <p className="field-hint">工作记录保存在各执行设备，业务地址直接连接。</p>
      </PanelHeader>
      {desktop.remoteRecoveryOnly && (
        <ConnectionNotice role="alert">
          本机执行已停止，仍需核对远端。可重新连接或明确停止已管理的远端；新工作暂不可用。再次退出可选择仅断开并保留待核对记录。
        </ConnectionNotice>
      )}
      <DetailSplit className="devices-layout" workspace={workspaceOpen && !!workspace && !register && !installing}>
        <aside className="device-list" aria-label="执行设备">
          <div className="device-list-actions">
            <Button
              type="button"
              variant="outline"

              disabled={!writable || !!register}
              onClick={(event) => {
                if (!allowLeave()) return;
                detailNavigation.open(event.currentTarget);
                viewGeneration.current++;
                setDetailClosed(false);
                setRegister("direct");
                setInstalling(false);
                setWorkspaceOpen(false);
                setPassword("");
              }}
            >
              连接已有 Worker
            </Button>
            <Button
              type="button"
              variant="outline"

              disabled={!writable || !!register}
              onClick={(event) => {
                if (!allowLeave()) return;
                detailNavigation.open(event.currentTarget);
                viewGeneration.current++;
                setInstalled(undefined);
                setAttaching(undefined);
                setDetailClosed(false);
                setRegister("ssh");
                setInstalling(false);
                setWorkspaceOpen(false);
                setPassword("");
              }}
            >
              登记远端设备
            </Button>
            <Button
              type="button"
              variant={installing ? "secondary" : "ghost"}

              disabled={!writable}
              onClick={(event) => {
                if (!allowLeave()) return;
                detailNavigation.open(event.currentTarget);
                setDetailClosed(false);
                setInstalling(true);
                setRegister(false);
                setWorkspaceOpen(false);
              }}
            >
              上传安装 Server
            </Button>
          </div>
          <Input
            type="search"
            ref={deviceSearchRef}
            aria-label="搜索执行设备"
            placeholder="搜索名称或地址"
            value={deviceSearch}
            onChange={(event) => setDeviceSearch(event.target.value)}
          />
          <DetailTableRegion aria-label="设备表格可横向滚动">
            <table role="table" className="device-table" aria-label="设备列表">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">
                    名称
                  </th>
                  <th role="columnheader" scope="col">
                    业务地址
                  </th>
                  <th role="columnheader" scope="col">
                    连接状态
                  </th>
                  <th role="columnheader" scope="col">
                    可用引擎
                  </th>
                  <th role="columnheader" scope="col">
                    运行任务
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                <tr role="row" data-selected={(!selected && !detailClosed && !register && !installing) || undefined}>
                  <td role="cell">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      title={desktop.ownership === "owned" ? "本机" : "主 Server"}
                      onClick={(event) => {
                        if (!allowLeave()) return;
                        detailNavigation.open(event.currentTarget);
                        viewGeneration.current++;
                        setSelected(undefined);
                        setWorkspaceOpen(false);
                        setRegister(false);
                        setInstalling(false);
                        setPassword("");
                        setDetailClosed(false);
                      }}
                    >
                      {desktop.ownership === "owned" ? "本机" : "主 Server"}
                    </Button>
                  </td>
                  <td role="cell">—</td>
                  <td role="cell">{online ? "已连接" : desktop.status === "starting" ? "正在连接" : "未连接"}</td>
                  <td role="cell">—</td>
                  <td role="cell">—</td>
                </tr>
                {visibleHosts.map((value) => {
                  const address = value.apiOrigin;
                  const cached = state.workspaces[value.id];
                  const engines = cached?.snapshot.engines
                    .filter((engine) => engine.available)
                    .map((engine) => engine.id)
                    .join("、");
                  const running =
                    cached &&
                    state.states[value.id]?.phase === "connected" &&
                    cached.target.instanceId === state.states[value.id]?.runtime?.instanceId
                      ? cached.snapshot.executions.filter((execution) => execution.status === "running").length
                      : undefined;
                  const chosen = selected === value.id && !register && !detailClosed;
                  return (
                    <tr role="row" key={value.id} data-selected={chosen || undefined}>
                      <td role="cell">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="device-record"
                          title={value.name}
                          aria-current={chosen ? "page" : undefined}
                          onClick={(event) => choose(value.id, event.currentTarget)}
                        >
                          <span className="block min-w-24 max-w-48 truncate">{value.name}</span>
                        </Button>
                      </td>
                      <td role="cell" title={address}>
                        {address}
                      </td>
                      <td role="cell" title={phases[state.states[value.id]?.phase ?? "disconnected"]}>
                        {phases[state.states[value.id]?.phase ?? "disconnected"]}
                      </td>
                      <td role="cell" title={engines || "—"}>
                        {engines || "—"}
                      </td>
                      <td role="cell">{running ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!visibleHosts.length && (
              <ListStatus
                loading={state.inventoryReadState === "loading"}
                failed={state.inventoryReadState === "failed"}
                loaded={state.inventoryReadState === "ready"}
                ready={online}
                empty={state.hosts.length ? "没有匹配的远端设备。" : "尚无远端设备。"}
              />
            )}
          </DetailTableRegion>
          {sources.map((source) => (
            <Button
              type="button"
              key={source.hostId}
              variant="ghost"

              onClick={(event) => choose(source.hostId, event.currentTarget)}
            >
              {source.name} · 已解除登记
            </Button>
          ))}
        </aside>
        <DetailPane ref={detailNavigation.pane} className="device-detail" aria-label="设备详情" hidden={detailClosed}>
          {!workspaceOpen && !register && !installing && (
            <PanelHeader
              className="device-detail-header"
              actions={
                <IconButton
                  icon={<X />}
                  label="关闭设备详情"
                  onClick={() => {
                    setDetailClosed(true);
                    detailNavigation.close(deviceSearchRef.current);
                  }}
                />
              }
            >
              <span>{host || archived ? "设备详情" : "主 Server"}</span>
            </PanelHeader>
          )}
          {state.error && <FormError>{state.error}</FormError>}
          {error && !decision && <FormError>{error}</FormError>}
          {notice && (
            <p role="status" className="device-notice">
              {notice}
            </p>
          )}
          {installing ? (
            <ServerInstallPage
              client={client.installations}
              ready={writable}
              active={active}
              onClose={() => setInstalling(false)}
              onInstalled={(receipt, settings) => {
                setInstallSettings(settings);
                setAttaching(undefined);
                setInstalled(receipt);
                setInstalling(false);
                setRegister("ssh");
              }}
            />
          ) : register === "direct" ? (
            <DirectWorkerForm
              client={client}
              ready={writable}
              onConnected={choose}
              onCancel={() => setRegister(false)}
            />
          ) : register === "ssh" ? (
            <HostForm
              client={client}
              bridge={client.bridge}
              ready={writable}
              onCreated={choose}
              installed={installed}
              installSettings={installed ? installSettings : undefined}
              attaching={attaching}
              onCancel={() => setRegister(false)}
            />
          ) : archived ? (
            <DeviceHistory history={history} instanceId={requested?.instanceId} />
          ) : host ? (
            <>
              <header className="device-summary">
                <div>
                  <h2>{host.name}</h2>
                  <p>{host.kind === "direct" ? host.apiOrigin : `${host.username}@${host.hostname}:${host.port}`}</p>
                </div>
                <Badge variant="outline">业务 · {phases[remote?.phase ?? "disconnected"]}</Badge>
                <Badge variant="outline">
                  SSH · {sshPhases[remote?.sshPhase ?? (ssh ? "disconnected" : "unconfigured")]}
                </Badge>
                <Button
                  type="button"
                  variant="outline"

                  disabled={readingWorkspace}
                  onClick={() => {
                    viewGeneration.current++;
                    setPassword("");
                    if (workspaceOpen) {
                      if (!allowLeave()) return;
                      setWorkspaceOpen(false);
                      return;
                    }
                    if (
                      remote?.phase !== "connected" ||
                      !remote.runtime ||
                      (workspace?.target.instanceId === remote.runtime.instanceId && !workspace.overviewOnly)
                    ) {
                      setWorkspaceOpen(true);
                      return;
                    }
                    setReadingWorkspace(true);
                    void act(async (current) => {
                      try {
                        const loaded = await client.refresh({
                          hostId: host.id,
                          instanceId: remote.runtime!.instanceId,
                        });
                        if (!loaded) throw new Error("远端工作区尚未读取，请稍后重试。");
                        if (current()) setWorkspaceOpen(true);
                      } finally {
                        if (current()) setReadingWorkspace(false);
                      }
                    });
                  }}
                >
                  {readingWorkspace ? "正在读取工作区…" : workspaceOpen ? "设备连接与记录" : "打开远端工作区"}
                </Button>
              </header>
              {!workspaceOpen && !readingWorkspace && remote?.phase === "connected" && remote.runtime && (
                <EnginePrograms
                  key={`${host.id}:${remote.runtime.instanceId}`}
                  bridge={client.bridge}
                  ready={active && writable}
                  target={{ hostId: host.id, instanceId: remote.runtime.instanceId }}
                  onChanged={
                    workspace && connected ? () => void client.refresh(workspace.target).catch(() => {}) : undefined
                  }
                />
              )}
              {!workspaceOpen && (
                <Button
                  type="button"
                  variant="outline"

                  disabled={!writable}
                  onClick={() => {
                    setInstalled(undefined);
                    setAttaching(host);
                    setRegister("ssh");
                  }}
                >
                  {host.kind === "direct" && !host.ssh ? "配置 SSH 管理" : "重新核对 SSH 管理"}
                </Button>
              )}
              {!workspaceOpen && (
                <Button
                  type="button"
                  variant="outline"

                  disabled={!writable || busy}
                  onClick={() =>
                    void act((current) => showDecision({ kind: "remove", hostId: host.id, name: host.name }, current))
                  }
                >
                  解除设备登记
                </Button>
              )}
              {!workspaceOpen &&
                (remote?.phase !== "connected" || !!requested?.instanceId || (history?.records.length ?? 0) > 1) && (
                  <DeviceHistory history={history} instanceId={requested?.instanceId} />
                )}
              {!workspaceOpen && host.kind === "direct" && (
                <DirectWorkerForm
                  key={host.id}
                  host={host}
                  remote={remote}
                  client={client}
                  ready={writable}
                  onConnected={() => {
                    setNotice("业务连接已重新验证。");
                    const target = client.getSnapshot().states[host.id]?.runtime;
                    if (requested?.view && target) {
                      const generation = viewGeneration.current;
                      void client
                        .refresh({ hostId: host.id, instanceId: target.instanceId })
                        .then(() => {
                          if (generation === viewGeneration.current) setWorkspaceOpen(true);
                        })
                        .catch((error) => {
                          if (generation === viewGeneration.current)
                            setError(errorMessage(error, "无法读取设备项目。"));
                        });
                    }
                  }}
                />
              )}
              {!workspaceOpen && ssh ? (
                <div className="device-overview">
                  <dl>
                    <dt>API 地址</dt>
                    <dd>{ssh.apiOrigin}</dd>
                    <dt>固定服务端口</dt>
                    <dd>{ssh.remotePort}</dd>
                    <dt>SSH 主机指纹</dt>
                    <dd>
                      <code>{ssh.hostKeySha256}</code>
                    </dd>
                    <dt>远端数据目录</dt>
                    <dd>{ssh.dataDir}</dd>
                    <dt>服务实例</dt>
                    <dd>{remote?.runtime?.instanceId ?? "尚未核对"}</dd>
                    <dt>远端计划任务</dt>
                    <dd>
                      {remote?.runtime?.cron === "running" ? "服务端调度中，SSH断连仍继续" : "调度未运行或尚未核对"}
                    </dd>
                  </dl>
                  {remote?.review?.needsReview && (
                    <ConnectionNotice role="status">
                      上次仅断开退出，远端服务及计划任务可能仍在运行。请重新连接核对，再明确停止。
                    </ConnectionNotice>
                  )}
                  {remote?.error && <p className="form-error">{remote.error}</p>}
                  <div className="field">
                    <Label htmlFor="ssh-business-address">核对业务地址</Label>
                    <Input
                      id="ssh-business-address"
                      type="url"
                      value={
                        businessDraft?.hostId === host.id
                          ? businessDraft.address
                          : (ssh.businessOrigin ?? ssh.apiOrigin)
                      }
                      onChange={(event) => setBusinessDraft({ hostId: host.id, address: event.target.value })}
                    />
                    <p className="field-hint">修正后点击连接并核对，复用当前 Worker 实例。</p>
                  </div>
                  {ssh.authentication === "password" && (
                    <div className="field">
                      <Label htmlFor="remote-password">本次 SSH 密码</Label>
                      <Input
                        id="remote-password"
                        type="password"
                        autoComplete="off"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                      />
                      <p className="field-hint">仅用于本次 SSH 认证，不保存到磁盘，离开设备连接页后清除。</p>
                    </div>
                  )}
                  <div className="device-actions">
                    <Button
                      type="button"
                      disabled={
                        !writable ||
                        busy ||
                        state.operations[host.id]?.some(
                          (value) => value.type === "start" && ["sending", "unknown"].includes(value.state),
                        )
                      }
                      variant="outline"

                      onClick={() => void act((current) => lifecycle(current))}
                    >
                      显式启动远端
                    </Button>
                    <Button
                      type="button"
                      disabled={!online || busy}
                      onClick={() => void act((current) => verifySsh(current))}
                    >
                      连接并核对
                    </Button>
                    {host.kind !== "direct" && remote?.candidateInstanceId && (
                      <Button
                        type="button"
                        variant="outline"

                        disabled={!online || busy}
                        onClick={() => void act((current) => verifySsh(current, remote.candidateInstanceId))}
                      >
                        确认重新绑定实例 {remote.candidateInstanceId}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"

                      disabled={!online || busy || remote?.phase !== "connected"}
                      onClick={() =>
                        void act(async (current) => {
                          client.setState(await client.run(host.id, () => client.bridge.disconnectRemoteHost(host.id)));
                          if (!current()) return;
                          setPassword("");
                          setNotice("连接已断开，未停止远端服务。");
                        })
                      }
                    >
                      仅断开连接
                    </Button>
                    <Button
                      type="button"
                      variant="outline"

                      disabled={!online || busy || !remote?.runtime?.instanceId}
                      onClick={() =>
                        void act(async (current) => {
                          const instanceId = remote!.runtime!.instanceId;
                          const pending = state.operations[host.id]?.find(
                            (item) =>
                              item.type === "stop" &&
                              item.instanceId === instanceId &&
                              ["sending", "unknown"].includes(item.state),
                          );
                          if (pending) {
                            await showDecision(
                              { kind: "review", hostId: host.id, instanceId, operationId: pending.operationId },
                              current,
                            );
                            return;
                          }
                          const preview = await client.run(host.id, () =>
                            client.bridge.previewRemoteStop({ hostId: host.id, instanceId }),
                          );
                          if (preview.instanceId !== instanceId) throw Error("停止预览不属于原实例。");
                          await showDecision({ kind: "stop", hostId: host.id, preview }, current);
                        })
                      }
                    >
                      确认停止此远端实例
                    </Button>
                  </div>
                  <section className="device-records">
                    <h3>生命周期记录</h3>
                    {!state.operations[host.id]?.length && <p className="muted">尚无启动或停止操作。</p>}
                    {state.operations[host.id]?.map((value) => (
                      <div key={value.operationId}>
                        <strong>
                          {value.type === "start" ? "启动" : "停止"} · {outcomes[value.state]}
                        </strong>
                        <small>{new Date(value.createdAt).toLocaleString()}</small>
                        {value.error && <p>{value.error}</p>}
                        {value.type === "stop" && value.instanceId && ["sending", "unknown"].includes(value.state) && (
                          <Button
                            type="button"
                            variant="outline"

                            onClick={() =>
                              void act((current) =>
                                showDecision(
                                  {
                                    kind: "review",
                                    hostId: host.id,
                                    instanceId: value.instanceId!,
                                    operationId: value.operationId,
                                  },
                                  current,
                                ),
                              )
                            }
                          >
                            核对原停止请求
                          </Button>
                        )}
                      </div>
                    ))}
                    <h3>远端操作记录</h3>
                    {!state.mutations[host.id]?.length && <p className="muted">尚无执行操作。</p>}
                    {state.mutations[host.id]
                      ?.slice(-20)
                      .reverse()
                      .map((value) => (
                        <div key={value.requestId}>
                          <strong>
                            {value.action} · {outcomes[value.state]}
                          </strong>
                          <small>{value.target}</small>
                          {value.error && <p>{value.error}</p>}
                        </div>
                      ))}
                  </section>
                </div>
              ) : (
                workspaceOpen && (
                  <>
                    {!connected && (
                      <ConnectionNotice role="status">
                        连接尚未确认或已断开。保留的记录仅供浏览，请返回“设备连接与记录”显式重新连接。不会自动重发消息。
                      </ConnectionNotice>
                    )}
                    {workspace ? null : (
                      <div className="remote-empty">
                        <h2>{connected ? "尚未读取此设备工作区" : "先连接此设备"}</h2>
                        <p>
                          {readingWorkspace
                            ? "正在读取此设备的配置与会话…"
                            : "返回设备连接页，核对远端服务后读取该设备的配置与会话。"}
                        </p>
                      </div>
                    )}
                  </>
                )
              )}
            </>
          ) : (
            <div className="remote-empty">
              <Button type="button" size="sm" variant="outline" onClick={onLocal}>
                主 Server 工作区
              </Button>
              <EnginePrograms
                key={desktop.instanceId}
                bridge={client.bridge}
                ready={active && writable}
                onChanged={onProgramsChanged}
              />
              <h2>连接你的执行设备</h2>
              <p>已有 Worker 可直接填写业务地址和连接凭据。</p>
              <p className="muted">远端需预先具备 Node、服务入口与执行引擎；应用不会自动安装。</p>
            </div>
          )}
          {Object.entries(state.workspaces)
            .filter(
              ([hostId, value]) =>
                !sources.some((source) => source.hostId === hostId && source.removedAt) &&
                (!value.overviewOnly || selected === hostId),
            )
            .map(([hostId, value]) => (
              <div
                className="remote-workspace-shell"
                key={`${desktop.instanceId}:${hostId}:${value.target.instanceId}`}
                hidden={!!register || !workspaceOpen || selected !== hostId}
              >
                <RemoteWorkspace
                  client={client}
                  leaveRegistration={leaveRegistration}
                  primaryInstanceId={desktop.instanceId}
                  dark={dark}
                  preparePresentation={preparePresentation}
                  executionPreferencesSources={executionPreferencesSources}
                  visible={active && !register && workspaceOpen && selected === hostId}
                  onOpenGroup={onOpenGroup}
                  onAgentDevice={onAgentDevice}
                  requestedGroup={requested?.hostId === hostId ? requested : undefined}
                  onSelectConversation={onSelectConversation ? (id) => onSelectConversation(hostId, id) : undefined}
                  workspace={value}
                  connected={
                    state.states[hostId]?.phase === "connected" &&
                    state.states[hostId]?.runtime?.instanceId === value.target.instanceId
                  }
                  connectionGeneration={state.connections[hostId] ?? 0}
                  writable={writable}
                  busy={!!state.busy[hostId]}
                  pollPaused={selected === hostId && workspaceOpen ? pausePoll : ignorePause}
                />
              </div>
            ))}
        </DetailPane>
      </DetailSplit>
      {decision && (
        <DeviceLifecycleDialog
          decision={decision}
          busy={decisionBusy}
          error={error}
          onClose={closeDecision}
          onConfirm={decide}
        />
      )}
    </section>
  );
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedDevicesPage(props: Omit<import("react").ComponentProps<typeof DevicesPage>, "client">) {
  const { devicesClient, browserClient, executionPreferencesSources } = useWorkbenchClients();
  return (
    <DevicesPage
      {...props}
      executionPreferencesSources={executionPreferencesSources}
      client={devicesClient}
      preparePresentation={() => browserClient.coverPresentation()}
    />
  );
}
