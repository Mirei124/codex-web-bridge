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
