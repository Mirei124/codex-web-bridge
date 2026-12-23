import { BackButton } from "../../components/ui/back-button";
import { useEffect, useMemo, useRef } from "react";
import type { DevicesClient, DeviceWorkspace } from "../devices/client";
import { KnowledgePage, type KnowledgeReferenceTargets } from "../knowledge-page";
import { RemoteKnowledgeAdapter } from "./remote";
export function RemoteKnowledge({
  documentId,
  documentVisit,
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
  documentVisit?: number;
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
  const applied = useRef<{ adapter: RemoteKnowledgeAdapter; id: string; visit?: number } | undefined>(undefined);
  useEffect(() => {
    if (!documentId) {
      applied.current = undefined;
      return;
    }
    if (!active || !ready) return;
    if (
      applied.current?.adapter === adapter &&
      applied.current.id === documentId &&
      applied.current.visit === documentVisit
    )
      return;
    applied.current = { adapter, id: documentId, visit: documentVisit };
    if (adapter.knowledge.getState().selectedId !== documentId) adapter.knowledge.select(documentId);
  }, [active, documentId, documentVisit, ready, adapter]);
  return active ? (
    <section className="flex min-h-[32rem] min-w-0 flex-col" aria-label={`${deviceLabel}的知识库`}>
      <BackButton label="返回远端会话" onBack={onClose} />
      <KnowledgePage
        flow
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
