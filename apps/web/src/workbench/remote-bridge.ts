import type { RemoteDesktopBridge, DesktopBridgeWire } from "@cwb/desktop-contracts";
import { unwrap } from "./wire-result";
export function connectRemoteDesktopBridge(wire: DesktopBridgeWire): RemoteDesktopBridge {
  return {
    remoteHosts: (...args) => unwrap(wire.remoteHosts(...args)),
    previewRemoteHost: (...args) => unwrap(wire.previewRemoteHost(...args)),
    confirmRemoteHost: (...args) => unwrap(wire.confirmRemoteHost(...args)),
    connectRemoteHost: (...args) => unwrap(wire.connectRemoteHost(...args)),
    disconnectRemoteHost: (...args) => unwrap(wire.disconnectRemoteHost(...args)),
    remoteHostState: (...args) => unwrap(wire.remoteHostState(...args)),
    remoteHostOperations: (...args) => unwrap(wire.remoteHostOperations(...args)),
    startRemoteHost: (...args) => unwrap(wire.startRemoteHost(...args)),
    stopRemoteHost: (...args) => unwrap(wire.stopRemoteHost(...args)),
    remoteSnapshot: (...args) => unwrap(wire.remoteSnapshot(...args)),
    remoteDirectoryList: (...args) => unwrap(wire.remoteDirectoryList(...args)),
    selectRemoteDirectory: (...args) => unwrap(wire.selectRemoteDirectory(...args)),
    remoteEngineConfigurations: (...args) => unwrap(wire.remoteEngineConfigurations(...args)),
    remoteAgentEngineConfiguration: (...args) => unwrap(wire.remoteAgentEngineConfiguration(...args)),
    remoteExecution: (...args) => unwrap(wire.remoteExecution(...args)),
    remoteRuntimeOperations: (...args) => unwrap(wire.remoteRuntimeOperations(...args)),
    createRemoteEngineConfiguration: (...args) => unwrap(wire.createRemoteEngineConfiguration(...args)),
    createRemoteAgent: (...args) => unwrap(wire.createRemoteAgent(...args)),
    selectRemoteEngineConfiguration: (...args) => unwrap(wire.selectRemoteEngineConfiguration(...args)),
    createRemoteConversation: (...args) => unwrap(wire.createRemoteConversation(...args)),
    changeRemoteDirectory: (...args) => unwrap(wire.changeRemoteDirectory(...args)),
    sendRemoteMessage: (...args) => unwrap(wire.sendRemoteMessage(...args)),
    cancelRemoteExecution: (...args) => unwrap(wire.cancelRemoteExecution(...args)),
    reconcileRemoteExecution: (...args) => unwrap(wire.reconcileRemoteExecution(...args)),
    steerRemoteMessage: (...args) => unwrap(wire.steerRemoteMessage(...args)),
    respondRemote: (...args) => unwrap(wire.respondRemote(...args)),
    chooseSshIdentityFile: (...args) => unwrap(wire.chooseSshIdentityFile(...args)),
  };
}
