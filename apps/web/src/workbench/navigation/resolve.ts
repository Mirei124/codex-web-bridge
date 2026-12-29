import type { DesktopBridge, RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { WorkbenchRoute } from "./routes";
/** A missing entity is proved by a successful read. Transport failures propagate and preserve the URL. */
export async function resolveRoute(
  route: WorkbenchRoute,
  input: {
    bridge: DesktopBridge;
    snapshot?: RuntimeSnapshot;
    hasDirectoryDraft?: (id: string) => boolean;
    clientKind: "electron" | "dashboard";
  },
): Promise<WorkbenchRoute | undefined> {
  const { bridge, snapshot, clientKind } = input;
  if (route.kind === "directory-conversation") return input.hasDirectoryDraft?.(route.draftId) ? route : undefined;
  if (route.kind === "native-conversation") return route; // The native view resolves the association on its original device.
  if (route.kind === "local-server" && clientKind === "dashboard") return undefined;
  if (!snapshot) {
    if (Object.keys(route).some((key) => key !== "kind")) throw Error("Workspace not loaded");
    return route;
  }
  if (route.kind === "conversation") {
    const conversation = snapshot.conversations.find((value) => value.id === route.conversationId && !value.purpose);
    return conversation && snapshot.agents.some((agent) => agent.id === conversation.agentId) ? route : undefined;
  }
  if (route.agentId && !snapshot.agents.some((agent) => agent.id === route.agentId)) return undefined;
  if (
    route.kind === "browser" &&
    route.browserAgentId &&
    !snapshot.agents.some((agent) => agent.id === route.browserAgentId)
  )
    return undefined;
  if (route.projectId && !(await bridge.projects()).some((project) => project.id === route.projectId)) return undefined;
  if (route.kind === "groups" && route.groupId && !(await bridge.groups()).some((group) => group.id === route.groupId))
    return undefined;
  if (route.kind === "devices" && route.hostId) {
    if (!(await bridge.remoteHosts()).some((host) => host.id === route.hostId)) {
      const known = await bridge
        .remoteDeviceHistory({ hostId: route.hostId, instanceId: route.remoteInstanceId })
        .catch((error: unknown) => {
          if ((error as { statusCode?: number } | undefined)?.statusCode === 404) return undefined;
          throw error;
        });
      return known?.sources.some((source) => source.hostId === route.hostId && source.removedAt) ? route : undefined;
    }
    if (route.remoteConversationId || route.remoteAgentId || route.remoteProjectId || route.remoteInstanceId) {
      const remote = await bridge.remoteHostState(route.hostId);
      // A disconnected device requires explicit connection, never an implicit connect to resolve a URL.
      if (remote.phase === "connected" && remote.runtime) {
        if (route.remoteInstanceId && route.remoteInstanceId !== remote.runtime.instanceId) {
          const known = await bridge.remoteDeviceHistory({ hostId: route.hostId, instanceId: route.remoteInstanceId });
          return known.records.some((record) => record.instanceId === route.remoteInstanceId) ? route : undefined;
        }
        const result = await bridge.remoteSnapshot({ hostId: route.hostId, instanceId: remote.runtime.instanceId });
        if (route.remoteProjectId && !result.snapshot.projects?.some((project) => project.id === route.remoteProjectId))
          return undefined;
        if (route.remoteAgentId && !result.snapshot.agents.some((agent) => agent.id === route.remoteAgentId))
          return undefined;
        if (
          route.remoteConversationId &&
          !result.snapshot.conversations.some(
            (value) =>
              value.id === route.remoteConversationId &&
              (route.groupId ? value.purpose?.groupId === route.groupId : !value.purpose),
          )
        )
          return undefined;
      }
    }
  }
  return route;
}
