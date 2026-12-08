import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { DockPanel, DockPanelKind } from "../../layout/conversation-dock";
import { WorkspaceClient } from "../workspace/client";
import { WorkspaceContent } from "../workspace/content";
import { ActivityPanel } from "../requests";
import { RemoteActionStatus } from "../conversation/remote-action-status";
import { remotePaneAvailability, type RemotePaneSource } from "./pane-source";
import { beforeRemoteDispatch } from "./source-scope";
export function RemoteWorkspacePane({
  source,
  panel,
  active,
  open,
}: {
  source: RemotePaneSource;
  panel: DockPanel;
  active: boolean;
  open(kind: DockPanelKind): void;
}) {
  const { client, registry, origin, workspace } = source;
  const snapshot = workspace.snapshot;
  const conversation = snapshot.conversations.find((value) => value.id === panel.conversationId && !value.purpose);
  const agent = snapshot.agents.find((value) => value.id === conversation?.agentId);
  const engine = snapshot.engines.find((value) => value.id === agent?.engine);
  const target = useMemo(() => ({ hostId: origin.hostId, instanceId: origin.instanceId }), [origin]);
  const files = useMemo(
    () =>
      new WorkspaceClient(client.bridge, { conversationId: panel.conversationId, remote: target }, (work) =>
        registry.read(origin, work),
      ),
    [client, registry, origin, target, panel.conversationId],
  );
  const availability = remotePaneAvailability(source);
  const kind = panel.kind === "conversation" ? "activity" : panel.kind;
  useEffect(() => {
    if (!availability.ready) {
      files.stop();
      return;
    }
    files.selectTab(kind);
    return files.start(snapshot.sequence);
  }, [files, availability.ready, kind, conversation?.cwd, source.epoch]);
  useSyncExternalStore(registry.actions.subscribe, registry.actions.getSnapshot);
  const actionBlocked = registry.actions.forSource(origin).some((record) => record.agentId === agent?.id);
  const bridge = useMemo(
    () => ({
      respond: async (response: Parameters<DesktopBridge["respond"]>[0]) => {
        const execution = snapshot.executions.find((value) => value.id === response.executionId);
        const request = snapshot.pending.find(
          (value) =>
            value.executionId === response.executionId &&
            value.requestId === response.requestId &&
            value.attempt === response.attempt &&
            value.nativeTurnId === response.nativeTurnId,
        );
        if (!execution || execution.agentId !== agent?.id || !request || request.conversationId !== conversation?.id)
          throw beforeRemoteDispatch("原审批目标尚未读取或已变化。");
        await registry.actions.respond(origin, source.label, execution, response);
      },
      cancelExecution: async (id: string) => {
        const execution = snapshot.executions.find((value) => value.id === id);
        if (!execution) throw beforeRemoteDispatch("原执行目标尚未读取。");
        return registry.actions.run(origin, source.label, execution, "cancelExecution");
      },
      reconcileExecution: async (id: string) => {
        const execution = snapshot.executions.find((value) => value.id === id);
        if (!execution) throw beforeRemoteDispatch("原执行目标尚未读取。");
        return registry.actions.run(origin, source.label, execution, "reconcileExecution");
      },
    }),
    [registry, origin, snapshot, source.label, agent?.id, conversation?.id],
  );
  if (!conversation) return <p role="status">此设备的工作区目标尚未读取或已不可用。</p>;
  return (
    <div className="file-workspace-panel workspace-dock-content">
      <p className="remote-pane-source">
        {source.label} · {conversation.title ?? "会话"}
      </p>
      {!availability.ready && <p role="status">原执行设备未连接，等待读取最新工作区。</p>}
      <RemoteActionStatus
        registry={registry}
        origin={origin}
        agentId={agent?.id}
        contextLabel={`工作区 ${conversation.id} `}
      />
      <WorkspaceContent
        client={files}
        tab={kind}
        cwd={conversation.cwd}
        ready={availability.ready}
        onSelectTab={open}
        activity={
          <ActivityPanel
            key={source.epoch}
            label={`活动与审批 · ${source.label} · ${conversation.title ?? conversation.id}`}
            disabled={!active || !availability.ready || actionBlocked}
            bridge={bridge}
            conversations={snapshot.conversations}
            agents={snapshot.agents}
            onConfigureAgent={source.configure}
            canReconcile={!!engine?.readOnlyReconciliation}
            executions={snapshot.executions.filter((value) => value.agentId === agent?.id)}
            requests={snapshot.pending.filter((value) => value.conversationId === conversation.id)}
          />
        }
      />
    </div>
  );
}
