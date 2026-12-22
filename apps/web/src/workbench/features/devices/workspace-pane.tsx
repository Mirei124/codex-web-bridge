import { FieldDescription } from "../../components/ui/field-description";
import { workerPendingSource } from "../pending/target";
import { respondToRemoteRequest } from "../pending/remote-response";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { DockPanel, OpenDockPanel } from "../../layout/conversation-dock";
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
  open: OpenDockPanel;
}) {
  const { client, registry, origin, workspace } = source;
  const snapshot = workspace.snapshot;
  const conversation = snapshot.conversations.find((value) => value.id === panel.conversationId && !value.purpose);
  const agent = snapshot.agents.find((value) => value.id === conversation?.agentId);
  const engine = snapshot.engines.find((value) => value.id === agent?.engine);
  const target = useMemo(() => ({ hostId: origin.hostId, instanceId: origin.instanceId }), [origin]);
  const files = useMemo(
    () =>
      new WorkspaceClient(
        client.bridge,
        { conversationId: panel.conversationId, remote: target },
        (work) => registry.read(origin, work),
        panel.filePath,
      ),
    [client, registry, origin, target, panel.conversationId, panel.filePath],
  );
  const availability = remotePaneAvailability(source);
  const kind = panel.kind === "conversation" ? "activity" : panel.kind === "file" ? "files" : panel.kind;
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
      respond: (response: Parameters<DesktopBridge["respond"]>[0]) =>
        respondToRemoteRequest(registry, origin, source.label, snapshot, panel.conversationId, response),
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
    [registry, origin, snapshot, source.label, panel.conversationId],
  );
  if (!conversation) return <p role="status">此设备的工作区目标尚未读取或已不可用。</p>;
  return (
    <div className="workspace-dock-content h-full w-full min-h-0 min-w-0 overflow-auto p-3">
      <FieldDescription className="mb-3 wrap-anywhere">
        {source.label} · {conversation.title ?? "会话"}
      </FieldDescription>
      {!availability.ready && <FieldDescription role="status">原执行设备未连接，等待读取最新工作区。</FieldDescription>}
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
        device={source.label}
        fixedPath={panel.filePath}
        onPinFile={(path) => open("files", path)}
        ready={availability.ready}
        attachImage={
          availability.ready
            ? (image) => {
                if (!remotePaneAvailability(source).ready) return false;
                const { quick, draftInstanceId } = client.quickAdapter(target, undefined, origin.primaryInstanceId);
                return quick.addSourceImages(draftInstanceId, panel.conversationId, [image]);
              }
            : undefined
        }
        groupReferenceWorkspace={
          availability.ready
            ? {
                groups: client.groups,
                instanceId: origin.primaryInstanceId,
                current: () => remotePaneAvailability(source).ready,
              }
            : undefined
        }
        referenceTargets={
          availability.ready
            ? {
                conversations: snapshot.conversations,
                add: (conversationId, reference) => {
                  if (
                    !remotePaneAvailability(source).ready ||
                    !snapshot.conversations.some((value) => value.id === conversationId && !value.purpose)
                  )
                    return false;
                  const { quick, draftInstanceId } = client.quickAdapter(target, undefined, origin.primaryInstanceId);
                  return quick.addSourceReference(draftInstanceId, conversationId, reference);
                },
              }
            : undefined
        }
        onSelectTab={open}
        activity={
          <ActivityPanel
            embedded
            key={source.epoch}
            source={workerPendingSource(origin.primaryInstanceId, origin.hostId, origin.instanceId)}
            responseOwner={client}
            offline={!availability.ready}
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
