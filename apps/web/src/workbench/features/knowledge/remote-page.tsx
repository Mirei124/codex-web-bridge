import { BackButton } from "../../components/back-button";
import { useEffect, useMemo } from "react";
import type { DevicesClient, DeviceWorkspace } from "../devices/client";
import { KnowledgePage, type KnowledgeReferenceTargets } from "../knowledge-page";
import { RemoteKnowledgeAdapter } from "./remote";
export function RemoteKnowledge({
  documentId,
  devices,
  workspace,
  connected,
  generation,
  active,
  ready,
  deviceLabel,
  onClose,
  referenceTargets,
  preparePresentation,
}: {
  documentId?: string;
  devices: DevicesClient;
  workspace: DeviceWorkspace;
  connected: boolean;
  generation: number;
  active: boolean;
  ready: boolean;
  deviceLabel: string;
  onClose(): void;
  referenceTargets?: KnowledgeReferenceTargets;
  preparePresentation?: () => Promise<() => void>;
}) {
  const adapter = useMemo(
    () => new RemoteKnowledgeAdapter(devices, workspace.target),
    [devices, workspace.target.hostId, workspace.target.instanceId],
  );
  adapter.connection(connected, generation);
  useEffect(() => {
    if (active && ready && documentId && adapter.knowledge.getState().selectedId !== documentId)
      adapter.knowledge.select(documentId);
  }, [active, documentId, ready, adapter]);
  return active ? (
    <section className="remote-library-panel" aria-label={`${deviceLabel}的知识库`}>
      <BackButton label="返回远端会话" onBack={onClose} />
      <KnowledgePage
        client={adapter.knowledge}
        ready={ready}
        headingLevel={2}
        referenceTargets={referenceTargets}
        preparePresentation={preparePresentation}
        deviceLabel={deviceLabel}
        pinTargets={{ projects: workspace.snapshot.projects ?? [], agents: workspace.snapshot.agents }}
        onServiceCheck={() => {}}
      />
    </section>
  ) : null;
}
