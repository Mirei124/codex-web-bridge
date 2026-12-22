import type { RemotePaneOrigin, RemoteConversationPanes } from "../conversation/remote-panes";
import type { DevicesClient, DeviceWorkspace } from "./client";
import type { ExecutionPreferencesSources } from "../execution-preferences/sources";
import type { ResourceClient } from "../resources/client";
export interface RemotePaneSource {
  readonly origin: RemotePaneOrigin;
  readonly client: DevicesClient;
  readonly registry: RemoteConversationPanes;
  readonly workspace: DeviceWorkspace;
  readonly label: string;
  readonly connected: boolean;
  readonly writable: boolean;
  readonly epoch: string;
  readonly options?: ExecutionPreferencesSources;
  readonly preparePresentation?: () => Promise<() => void>;
  readonly resources: ResourceClient;
  manageResources(): void;
  configure(agentId: string): void;
  project(projectId: string): void;
  chooseDirectory(conversationId: string, sourceInvoker?: HTMLElement): Promise<void>;
  cancelDirectory(conversationId: string): void;
}
export function remotePaneAvailability(source: RemotePaneSource) {
  const state = source.client.getSnapshot().states[source.origin.hostId];
  const ready =
    source.connected &&
    source.client.sources.ownerAvailable &&
    source.origin.primaryInstanceId === source.client.sources.owner &&
    state?.phase === "connected" &&
    state.runtime?.instanceId === source.origin.instanceId;
  return {
    ready,
    writable:
      ready &&
      source.writable &&
      source.client.sources.primaryReady &&
      source.workspace.snapshot.healthy &&
      !source.workspace.snapshot.closing,
  };
}
