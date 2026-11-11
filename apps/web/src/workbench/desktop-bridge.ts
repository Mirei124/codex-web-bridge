import type { DesktopBridge, DesktopBridgeWire, DesktopResult } from "@cwb/desktop-contracts";

/** Reconstruct failures in the renderer world, after copying only safe data across contextBridge. */
async function unwrap<T>(promise: Promise<DesktopResult<T>>): Promise<T> {
  const result = await promise;
  if (result.ok) return result.value;
  const error = new Error(result.message);
  const status = result.statusCode;
  if (typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599)
    Object.assign(error, { statusCode: status });
  throw error;
}
export function connectDesktopBridge(wire: DesktopBridgeWire): DesktopBridge {
  return {
    chooseSkillDirectory: (...args) => unwrap(wire.chooseSkillDirectory(...args)),
    skillResources: (...args) => unwrap(wire.skillResources(...args)),
    skillSource: (...args) => unwrap(wire.skillSource(...args)),
    createSkillResource: (...args) => unwrap(wire.createSkillResource(...args)),
    updateSkillResource: (...args) => unwrap(wire.updateSkillResource(...args)),
    deleteSkillResource: (...args) => unwrap(wire.deleteSkillResource(...args)),
    mcpResources: (...args) => unwrap(wire.mcpResources(...args)),
    createMcpResource: (...args) => unwrap(wire.createMcpResource(...args)),
    updateMcpResource: (...args) => unwrap(wire.updateMcpResource(...args)),
    deleteMcpResource: (...args) => unwrap(wire.deleteMcpResource(...args)),
    agentResources: (...args) => unwrap(wire.agentResources(...args)),
    selectAgentResources: (...args) => unwrap(wire.selectAgentResources(...args)),
    chooseNativeEngineFile: (...args) => unwrap(wire.chooseNativeEngineFile(...args)),
    engineConfigurations: (...args) => unwrap(wire.engineConfigurations(...args)),
    previewClaudeImport: (...args) => unwrap(wire.previewClaudeImport(...args)),
    confirmClaudeImport: (...args) => unwrap(wire.confirmClaudeImport(...args)),
    previewCodexImport: (...args) => unwrap(wire.previewCodexImport(...args)),
    confirmCodexImport: (...args) => unwrap(wire.confirmCodexImport(...args)),
    createEngineConfiguration: (...args) => unwrap(wire.createEngineConfiguration(...args)),
    updateEngineConfiguration: (...args) => unwrap(wire.updateEngineConfiguration(...args)),
    deleteEngineConfiguration: (...args) => unwrap(wire.deleteEngineConfiguration(...args)),
    agentEngineConfiguration: (...args) => unwrap(wire.agentEngineConfiguration(...args)),
    selectAgentEngineConfiguration: (...args) => unwrap(wire.selectAgentEngineConfiguration(...args)),
    cronSnapshot: (...args) => unwrap(wire.cronSnapshot(...args)),
    createCronPlan: (...args) => unwrap(wire.createCronPlan(...args)),
    editCronPlan: (...args) => unwrap(wire.editCronPlan(...args)),
    enableCronPlan: (...args) => unwrap(wire.enableCronPlan(...args)),
    runCronPlan: (...args) => unwrap(wire.runCronPlan(...args)),
    cancelCronPending: (...args) => unwrap(wire.cancelCronPending(...args)),
    deleteCronPlan: (...args) => unwrap(wire.deleteCronPlan(...args)),
    state: (...args) => unwrap(wire.state(...args)),
    snapshot: (...args) => unwrap(wire.snapshot(...args)),
    chooseDirectory: (...args) => unwrap(wire.chooseDirectory(...args)),
    knowledgeList: (...args) => unwrap(wire.knowledgeList(...args)),
    knowledgeDocument: (...args) => unwrap(wire.knowledgeDocument(...args)),
    createKnowledgeDocument: (...args) => unwrap(wire.createKnowledgeDocument(...args)),
    saveKnowledgeDocument: (...args) => unwrap(wire.saveKnowledgeDocument(...args)),
    agentDocuments: (...args) => unwrap(wire.agentDocuments(...args)),
    saveAgentDocument: (...args) => unwrap(wire.saveAgentDocument(...args)),
    createAgent: (...args) => unwrap(wire.createAgent(...args)),
    createConversation: (...args) => unwrap(wire.createConversation(...args)),
    changeDirectory: (...args) => unwrap(wire.changeDirectory(...args)),
    sendMessage: (...args) => unwrap(wire.sendMessage(...args)),
    steerMessage: (...args) => unwrap(wire.steerMessage(...args)),
    cancelExecution: (...args) => unwrap(wire.cancelExecution(...args)),
    reconcileExecution: (...args) => unwrap(wire.reconcileExecution(...args)),
    respond: (...args) => unwrap(wire.respond(...args)),
    requestQuit: (...args) => unwrap(wire.requestQuit(...args)),
    onRuntimeEvent: (listener) => wire.onRuntimeEvent(listener),
    onState: (listener) => wire.onState(listener),
  };
}
