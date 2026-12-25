import { vi } from "vitest";
import type { RemoteDesktopBridge } from "@cwb/desktop-contracts";
export function remoteTestBridge() {
  return {
    remoteConversationExecutionPreferences: vi.fn<RemoteDesktopBridge["remoteConversationExecutionPreferences"]>(
      async () => {
        throw Error("Execution preferences fixture not configured");
      },
    ),
    saveRemoteConversationExecutionPreferences: vi.fn<
      RemoteDesktopBridge["saveRemoteConversationExecutionPreferences"]
    >(async () => {
      throw Error("Execution preferences fixture not configured");
    }),
    remoteExecutionPreferencesReceipt: vi.fn<RemoteDesktopBridge["remoteExecutionPreferencesReceipt"]>(async () => {
      throw Error("Execution preferences fixture not configured");
    }),
    chooseServerPackageDirectory: vi.fn<RemoteDesktopBridge["chooseServerPackageDirectory"]>(async () => {
      throw Error("Install fixture not configured");
    }),
    previewServerInstall: vi.fn<RemoteDesktopBridge["previewServerInstall"]>(async () => {
      throw Error("Install fixture not configured");
    }),
    confirmServerInstall: vi.fn<RemoteDesktopBridge["confirmServerInstall"]>(async () => {
      throw Error("Install fixture not configured");
    }),
    serverInstallReceipt: vi.fn<RemoteDesktopBridge["serverInstallReceipt"]>(async () => {
      throw Error("Install fixture not configured");
    }),
    serverInstallReceipts: vi.fn<RemoteDesktopBridge["serverInstallReceipts"]>(async () => {
      throw Error("Install fixture not configured");
    }),
    inspectServerInstall: vi.fn<RemoteDesktopBridge["inspectServerInstall"]>(async () => {
      throw Error("Install fixture not configured");
    }),
    previewRemoteBootstrap: vi.fn<RemoteDesktopBridge["previewRemoteBootstrap"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    probeRemoteBootstrap: vi.fn<RemoteDesktopBridge["probeRemoteBootstrap"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    remoteWorkbenchPreferences: vi.fn<RemoteDesktopBridge["remoteWorkbenchPreferences"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    saveRemoteWorkbenchPreferences: vi.fn<RemoteDesktopBridge["saveRemoteWorkbenchPreferences"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    startRemoteConversation: vi.fn<RemoteDesktopBridge["startRemoteConversation"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    remoteConversationStartReceipt: vi.fn<RemoteDesktopBridge["remoteConversationStartReceipt"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    moveRemoteConversationProject: vi.fn<RemoteDesktopBridge["moveRemoteConversationProject"]>(async () => {
      throw Error("Remote project move fixture not configured");
    }),
    renameRemoteConversation: vi.fn<RemoteDesktopBridge["renameRemoteConversation"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    remoteCronRunDetails: vi.fn<RemoteDesktopBridge["remoteCronRunDetails"]>(async () => {
      throw Error("unused");
    }),
    remoteCronSnapshot: vi.fn<RemoteDesktopBridge["remoteCronSnapshot"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    remoteCronManualReceipt: vi.fn<RemoteDesktopBridge["remoteCronManualReceipt"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    createRemoteCronPlan: vi.fn<RemoteDesktopBridge["createRemoteCronPlan"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    updateRemoteCronPlan: vi.fn<RemoteDesktopBridge["updateRemoteCronPlan"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    enableRemoteCronPlan: vi.fn<RemoteDesktopBridge["enableRemoteCronPlan"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    runRemoteCronPlan: vi.fn<RemoteDesktopBridge["runRemoteCronPlan"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    stopRemoteCronBash: vi.fn<RemoteDesktopBridge["stopRemoteCronBash"]>(async () => {
      throw Error("unused");
    }),
    cancelRemoteCronPending: vi.fn<RemoteDesktopBridge["cancelRemoteCronPending"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    removeRemoteCronPlan: vi.fn<RemoteDesktopBridge["removeRemoteCronPlan"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    remoteEngineSources: vi.fn<RemoteDesktopBridge["remoteEngineSources"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    selectRemoteEngineSource: vi.fn<RemoteDesktopBridge["selectRemoteEngineSource"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    previewRemoteEngineImport: vi.fn<RemoteDesktopBridge["previewRemoteEngineImport"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    previewRemoteEngineAuthImport: vi.fn<RemoteDesktopBridge["previewRemoteEngineAuthImport"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    remoteEngineImportReceipt: vi.fn<RemoteDesktopBridge["remoteEngineImportReceipt"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    updateRemoteEngineConfiguration: vi.fn<RemoteDesktopBridge["updateRemoteEngineConfiguration"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    removeRemoteEngineConfiguration: vi.fn<RemoteDesktopBridge["removeRemoteEngineConfiguration"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    confirmRemoteEngineImport: vi.fn<RemoteDesktopBridge["confirmRemoteEngineImport"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    confirmRemoteEngineAuthImport: vi.fn<RemoteDesktopBridge["confirmRemoteEngineAuthImport"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    remoteAgentDocuments: vi.fn<RemoteDesktopBridge["remoteAgentDocuments"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    saveRemoteAgentDocument: vi.fn<RemoteDesktopBridge["saveRemoteAgentDocument"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    undoRemoteAgentMemory: vi.fn<RemoteDesktopBridge["undoRemoteAgentMemory"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    remoteSkills: vi.fn<RemoteDesktopBridge["remoteSkills"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    previewRemoteMcpImport: vi.fn<RemoteDesktopBridge["previewRemoteMcpImport"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    confirmRemoteMcpImport: vi.fn<RemoteDesktopBridge["confirmRemoteMcpImport"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    remoteMcpImportRecords: vi.fn<RemoteDesktopBridge["remoteMcpImportRecords"]>(async () => []),
    remoteMcpImportReceipt: vi.fn<RemoteDesktopBridge["remoteMcpImportReceipt"]>(async ({ previewId }) => ({
      state: "not_found",
      previewId,
    })),
    remoteNativeResourceDiscovery: vi.fn(
      async (): ReturnType<RemoteDesktopBridge["remoteNativeResourceDiscovery"]> => ({
        initialized: false,
        sources: [],
        items: [],
      }),
    ),
    remoteMcpDetails: vi.fn<RemoteDesktopBridge["remoteMcpDetails"]>(async () => {
      throw Error("Fixture not configured");
    }),
    testRemoteMcp: vi.fn<RemoteDesktopBridge["testRemoteMcp"]>(async () => {
      throw Error("Fixture not configured");
    }),
    remoteMcp: vi.fn<RemoteDesktopBridge["remoteMcp"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    remoteSkillSource: vi.fn<RemoteDesktopBridge["remoteSkillSource"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    remoteAgentResources: vi.fn<RemoteDesktopBridge["remoteAgentResources"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    remoteKnowledgeList: vi.fn<RemoteDesktopBridge["remoteKnowledgeList"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    pinRemoteKnowledge: vi.fn<RemoteDesktopBridge["pinRemoteKnowledge"]>(async () => {
      throw Error("not configured");
    }),
    remoteKnowledgeHistory: vi.fn<RemoteDesktopBridge["remoteKnowledgeHistory"]>(async () => ({})),
    mutateRemoteKnowledgeHistory: vi.fn<RemoteDesktopBridge["mutateRemoteKnowledgeHistory"]>(async () => {
      throw Error("not mocked");
    }),
    remoteKnowledgeDocument: vi.fn<RemoteDesktopBridge["remoteKnowledgeDocument"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    selectRemoteSkillDirectory: vi.fn<RemoteDesktopBridge["selectRemoteSkillDirectory"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    createRemoteSkill: vi.fn<RemoteDesktopBridge["createRemoteSkill"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    updateRemoteSkill: vi.fn<RemoteDesktopBridge["updateRemoteSkill"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    restoreRemoteDiscoveredSkill: vi.fn<RemoteDesktopBridge["restoreRemoteDiscoveredSkill"]>(async () => {
      throw Error("Fixture not configured");
    }),
    removeRemoteSkill: vi.fn<RemoteDesktopBridge["removeRemoteSkill"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    createRemoteMcp: vi.fn<RemoteDesktopBridge["createRemoteMcp"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    updateRemoteMcp: vi.fn<RemoteDesktopBridge["updateRemoteMcp"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    removeRemoteMcp: vi.fn<RemoteDesktopBridge["removeRemoteMcp"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    selectRemoteAgentResources: vi.fn<RemoteDesktopBridge["selectRemoteAgentResources"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    createRemoteKnowledge: vi.fn<RemoteDesktopBridge["createRemoteKnowledge"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
    saveRemoteKnowledge: vi.fn<RemoteDesktopBridge["saveRemoteKnowledge"]>(async () => {
      throw Error("Remote fixture not configured");
    }),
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
    connectDirectRemoteHost: vi.fn<RemoteDesktopBridge["connectDirectRemoteHost"]>(),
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
    remoteDeviceHistory: vi.fn<RemoteDesktopBridge["remoteDeviceHistory"]>(async () => ({ sources: [], records: [] })),
    removeRemoteRegistration: vi.fn<RemoteDesktopBridge["removeRemoteRegistration"]>(),
    previewRemoteStop: vi.fn<RemoteDesktopBridge["previewRemoteStop"]>(),
    reviewRemoteStop: vi.fn<RemoteDesktopBridge["reviewRemoteStop"]>(),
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
    remoteConversationTraces: vi.fn<RemoteDesktopBridge["remoteConversationTraces"]>(async () => {
      throw Error("Remote fixture not configured");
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
    setRemoteAgentPaused: vi.fn<RemoteDesktopBridge["setRemoteAgentPaused"]>(async () => {
      throw Error("Fixture not configured");
    }),
    updateRemoteAgentProfile: vi.fn<RemoteDesktopBridge["updateRemoteAgentProfile"]>(async () => {
      throw Error("not implemented");
    }),
    setRemoteAgentArchived: vi.fn<RemoteDesktopBridge["setRemoteAgentArchived"]>(async () => {
      throw Error("Fixture not configured");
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
    continueRemoteConfigurationConflict: vi.fn<RemoteDesktopBridge["continueRemoteConfigurationConflict"]>(async () => {
      throw Error("Unconfigured test fixture");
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
