import { primaryPendingSource } from "../pending/target";
import { useEffect, useMemo } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { WorkbenchShell } from "../../use-workbench-shell";
import type { OpenDockPanel } from "../../layout/conversation-dock";
import type { PrimaryPanel } from "../../layout/primary-dock";
import { useWorkbenchClients } from "../../clients-context";
import { WorkspaceClient } from "./client";
import { WorkspaceContent } from "./content";
import { ActivityPanel } from "../requests";
export function PrimaryWorkspacePane({
  shell,
  bridge,
  instanceId,
  panel,
  open,
}: {
  shell: WorkbenchShell;
  bridge: DesktopBridge;
  instanceId: string;
  panel: PrimaryPanel;
  open: OpenDockPanel;
}) {
  const { conversationPanes, quickClient, groupsClient } = useWorkbenchClients();
  const activityBridge = useMemo(
    () => ({
      ...bridge,
      respond: (...args: Parameters<DesktopBridge["respond"]>) =>
        conversationPanes.runPrimary(instanceId, () => bridge.respond(...args)),
      cancelExecution: (...args: Parameters<DesktopBridge["cancelExecution"]>) =>
        conversationPanes.runPrimary(instanceId, () => bridge.cancelExecution(...args)),
      reconcileExecution: (...args: Parameters<DesktopBridge["reconcileExecution"]>) =>
        conversationPanes.runPrimary(instanceId, () => bridge.reconcileExecution(...args)),
    }),
    [bridge, conversationPanes, instanceId],
  );
  const snapshot = shell.desktop.instanceId === instanceId ? shell.snapshot : undefined;
  const conversation = snapshot?.conversations.find((value) => value.id === panel.conversationId && !value.purpose);
  const agent = snapshot?.agents.find((value) => value.id === conversation?.agentId);
  const engine = snapshot?.engines.find((value) => value.id === agent?.engine);
  const client = useMemo(
    () =>
      new WorkspaceClient(
        bridge,
        { conversationId: panel.conversationId },
        (work) => conversationPanes.runPrimary(instanceId, work),
        panel.filePath,
      ),
    [bridge, panel.conversationId, panel.filePath, conversationPanes, instanceId],
  );
  const ready = !!conversation && shell.ready && shell.desktop.instanceId === instanceId;
  const kind = panel.kind === "conversation" ? "activity" : panel.kind === "file" ? "files" : panel.kind;
  useEffect(() => {
    if (!ready) {
      client.stop();
      return;
    }
    client.selectTab(kind);
    return client.start(snapshot?.sequence ?? 0);
  }, [client, ready, kind, conversation?.cwd]);
  if (!conversation) return <p role="status">原执行来源或会话尚不可用。</p>;
  return (
    <div className="workspace-dock-content h-full w-full min-h-0 min-w-0 overflow-auto p-3">
      <WorkspaceContent
        client={client}
        tab={kind}
        cwd={conversation.cwd}
        device="主 Server"
        fixedPath={panel.filePath}
        onPinFile={(path) => open("files", path)}
        ready={ready}
        attachImage={
          ready ? (image) => quickClient.addSourceImages(instanceId, panel.conversationId, [image]) : undefined
        }
        groupReferenceWorkspace={
          ready
            ? {
                groups: groupsClient,
                instanceId,
                current: () => ready && shell.desktop.instanceId === instanceId,
              }
            : undefined
        }
        referenceTargets={
          ready && snapshot
            ? {
                conversations: snapshot.conversations,
                add: (conversationId, reference) =>
                  ready &&
                  snapshot.conversations.some((value) => value.id === conversationId && !value.purpose) &&
                  quickClient.addSourceReference(instanceId, conversationId, reference),
              }
            : undefined
        }
        onSelectTab={open}
        activity={
          <ActivityPanel
            embedded
            bridge={activityBridge}
            source={primaryPendingSource(instanceId)}
            responseOwner={bridge}
            disabled={!ready}
            offline={!ready}
            conversations={snapshot?.conversations}
            agents={snapshot?.agents}
            onConfigureAgent={(agentId) => shell.navigate({ kind: "agent-configuration", agentId })}
            executions={snapshot?.executions.filter((value) => value.agentId === agent?.id) ?? []}
            requests={snapshot?.pending.filter((value) => value.conversationId === panel.conversationId) ?? []}
            canReconcile={!!engine?.readOnlyReconciliation}
          />
        }
      />
    </div>
  );
}
