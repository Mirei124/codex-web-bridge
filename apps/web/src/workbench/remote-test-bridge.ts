import { vi } from "vitest";
import type { RemoteDesktopBridge } from "@cwb/desktop-contracts";
export function remoteTestBridge() {
  return {
    remoteProjects: vi.fn<RemoteDesktopBridge["remoteProjects"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    remoteProject: vi.fn<RemoteDesktopBridge["remoteProject"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    remoteProjectOperation: vi.fn<RemoteDesktopBridge["remoteProjectOperation"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    createRemoteProject: vi.fn<RemoteDesktopBridge["createRemoteProject"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    updateRemoteProject: vi.fn<RemoteDesktopBridge["updateRemoteProject"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    remoteHosts: vi.fn<RemoteDesktopBridge["remoteHosts"]>(async () => {
      return [];
    }),
    previewRemoteHost: vi.fn<RemoteDesktopBridge["previewRemoteHost"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    confirmRemoteHost: vi.fn<RemoteDesktopBridge["confirmRemoteHost"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    connectRemoteHost: vi.fn<RemoteDesktopBridge["connectRemoteHost"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    disconnectRemoteHost: vi.fn<RemoteDesktopBridge["disconnectRemoteHost"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    remoteHostState: vi.fn<RemoteDesktopBridge["remoteHostState"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    remoteHostOperations: vi.fn<RemoteDesktopBridge["remoteHostOperations"]>(async () => {
      return [];
    }),
    startRemoteHost: vi.fn<RemoteDesktopBridge["startRemoteHost"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    stopRemoteHost: vi.fn<RemoteDesktopBridge["stopRemoteHost"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    remoteSnapshot: vi.fn<RemoteDesktopBridge["remoteSnapshot"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    remoteDirectoryList: vi.fn<RemoteDesktopBridge["remoteDirectoryList"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    selectRemoteDirectory: vi.fn<RemoteDesktopBridge["selectRemoteDirectory"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    remoteEngineConfigurations: vi.fn<RemoteDesktopBridge["remoteEngineConfigurations"]>(async () => {
      return [];
    }),
    remoteAgentEngineConfiguration: vi.fn<RemoteDesktopBridge["remoteAgentEngineConfiguration"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    remoteExecution: vi.fn<RemoteDesktopBridge["remoteExecution"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    remoteRuntimeOperations: vi.fn<RemoteDesktopBridge["remoteRuntimeOperations"]>(async () => {
      return [];
    }),
    createRemoteEngineConfiguration: vi.fn<RemoteDesktopBridge["createRemoteEngineConfiguration"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    createRemoteAgent: vi.fn<RemoteDesktopBridge["createRemoteAgent"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    selectRemoteEngineConfiguration: vi.fn<RemoteDesktopBridge["selectRemoteEngineConfiguration"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    createRemoteConversation: vi.fn<RemoteDesktopBridge["createRemoteConversation"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    changeRemoteDirectory: vi.fn<RemoteDesktopBridge["changeRemoteDirectory"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    sendRemoteMessage: vi.fn<RemoteDesktopBridge["sendRemoteMessage"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    cancelRemoteExecution: vi.fn<RemoteDesktopBridge["cancelRemoteExecution"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    reconcileRemoteExecution: vi.fn<RemoteDesktopBridge["reconcileRemoteExecution"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    steerRemoteMessage: vi.fn<RemoteDesktopBridge["steerRemoteMessage"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    respondRemote: vi.fn<RemoteDesktopBridge["respondRemote"]>(async () => {
      throw new Error("Remote fixture not configured");
    }),
    chooseSshIdentityFile: vi.fn<RemoteDesktopBridge["chooseSshIdentityFile"]>(async () => {
      return undefined;
    }),
  } satisfies RemoteDesktopBridge;
}
