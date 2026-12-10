import { useMemo } from "react";
import Button from "@douyinfe/semi-ui/lib/es/button";
import type { DevicesClient, DeviceWorkspace } from "../devices/client";
import { KnowledgePage, type KnowledgeReferenceTargets } from "../knowledge-page";
import { RemoteKnowledgeAdapter } from "./remote";
export function RemoteKnowledge({
  devices,
  workspace,
  connected,
  generation,
  active,
  ready,
  deviceLabel,
  onClose,
  referenceTargets,
}: {
  devices: DevicesClient;
  workspace: DeviceWorkspace;
  connected: boolean;
  generation: number;
  active: boolean;
  ready: boolean;
  deviceLabel: string;
  onClose(): void;
  referenceTargets?: KnowledgeReferenceTargets;
}) {
  const adapter = useMemo(
    () => new RemoteKnowledgeAdapter(devices, workspace.target),
    [devices, workspace.target.hostId, workspace.target.instanceId],
  );
  adapter.connection(connected, generation);
  return active ? (
    <section className="remote-library-panel" aria-label={`${deviceLabel}的知识库`}>
      <Button htmlType="button" theme="borderless" type="tertiary" onClick={onClose}>
        返回远端会话
      </Button>
      <KnowledgePage
        client={adapter.knowledge}
        ready={ready}
        headingLevel={2}
        referenceTargets={referenceTargets}
        deviceLabel={deviceLabel}
        pinTargets={{ projects: workspace.snapshot.projects ?? [], agents: workspace.snapshot.agents }}
        onServiceCheck={() => {}}
      />
    </section>
  ) : null;
}
