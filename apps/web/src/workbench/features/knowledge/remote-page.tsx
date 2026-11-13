import { useMemo } from "react";
import { Button } from "../../components/ui/button";
import type { DevicesClient, DeviceWorkspace } from "../devices/client";
import { KnowledgePage } from "../knowledge-page";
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
}: {
  devices: DevicesClient;
  workspace: DeviceWorkspace;
  connected: boolean;
  generation: number;
  active: boolean;
  ready: boolean;
  deviceLabel: string;
  onClose(): void;
}) {
  const adapter = useMemo(
    () => new RemoteKnowledgeAdapter(devices, workspace.target),
    [devices, workspace.target.hostId, workspace.target.instanceId],
  );
  adapter.connection(connected, generation);
  return active ? (
    <section className="remote-library-panel" aria-label={`${deviceLabel}的知识库`}>
      <Button type="button" variant="ghost" onClick={onClose}>
        返回远端会话
      </Button>
      <KnowledgePage
        client={adapter.knowledge}
        ready={ready}
        headingLevel={2}
        deviceLabel={deviceLabel}
        onServiceCheck={() => {}}
      />
    </section>
  ) : null;
}
