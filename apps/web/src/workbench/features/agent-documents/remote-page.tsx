import { useMemo } from "react";
import type { Agent } from "@cwb/runtime-core";
import type { DevicesClient, DeviceWorkspace } from "../devices/client";
import { AgentConfiguration } from "../agent-configuration";
import { RemoteAgentDocumentsAdapter } from "./remote";
export function RemoteAgentDocuments({
  devices,
  workspace,
  agent,
  connected,
  generation,
  active,
  ready,
  deviceLabel,
  adapter: sharedAdapter,
}: {
  devices: DevicesClient;
  workspace: DeviceWorkspace;
  agent?: Agent;
  connected: boolean;
  generation: number;
  active: boolean;
  ready: boolean;
  deviceLabel: string;
  adapter?: RemoteAgentDocumentsAdapter;
}) {
  const adapter = useMemo(
    () => sharedAdapter ?? new RemoteAgentDocumentsAdapter(devices, workspace.target),
    [sharedAdapter, devices, workspace.target.hostId, workspace.target.instanceId],
  );
  adapter.connection(connected, generation);
  return active && agent ? (
    <AgentConfiguration
      client={adapter.documents}
      agent={agent}
      ready={ready}
      headingLevel={2}
      deviceLabel={deviceLabel}
    />
  ) : null;
}
