import { contextBridge, ipcRenderer } from "electron";
import type { DesktopBridgeWire, DesktopResult, DesktopState } from "@cwb/desktop-contracts";
import type { RuntimeEventEnvelope } from "@cwb/runtime-core";
async function invoke<T>(channel: string, input?: unknown): Promise<DesktopResult<T>> {
  try {
    return (await ipcRenderer.invoke(channel, input)) as DesktopResult<T>;
  } catch {
    // Transport failure has an unknown outcome; never misclassify it as a rejection.
    return { ok: false, message: "与本机服务的连接中断，请核对操作结果。" };
  }
}
const bridge: DesktopBridgeWire = {
  chooseSkillDirectory: () => invoke("workbench:choose-skill-directory"),
  skillResources: () => invoke("workbench:skill-resources"),
  skillSource: (id) => invoke("workbench:skill-source", id),
  createSkillResource: (input) => invoke("workbench:create-skill-resource", input),
  updateSkillResource: (input) => invoke("workbench:update-skill-resource", input),
  deleteSkillResource: (id) => invoke("workbench:delete-skill-resource", id),
  mcpResources: () => invoke("workbench:mcp-resources"),
  createMcpResource: (input) => invoke("workbench:create-mcp-resource", input),
  updateMcpResource: (input) => invoke("workbench:update-mcp-resource", input),
  deleteMcpResource: (id) => invoke("workbench:delete-mcp-resource", id),
  agentResources: (id) => invoke("workbench:agent-resources", id),
  selectAgentResources: (input) => invoke("workbench:select-agent-resources", input),
  chooseNativeEngineFile: (kind) => invoke("workbench:choose-native-engine-file", kind),
  engineConfigurations: () => invoke("workbench:engine-configurations"),
  previewClaudeImport: (input) => invoke("workbench:preview-claude-import", input),
  confirmClaudeImport: (id) => invoke("workbench:confirm-claude-import", id),
  previewCodexImport: (input) => invoke("workbench:preview-codex-import", input),
  confirmCodexImport: (id) => invoke("workbench:confirm-codex-import", id),
  createEngineConfiguration: (input) => invoke("workbench:create-engine-configuration", input),
  updateEngineConfiguration: (input) => invoke("workbench:update-engine-configuration", input),
  deleteEngineConfiguration: (id) => invoke("workbench:delete-engine-configuration", id),
  agentEngineConfiguration: (id) => invoke("workbench:agent-engine-configuration", id),
  selectAgentEngineConfiguration: (input) => invoke("workbench:select-agent-engine-configuration", input),
  cronSnapshot: () => invoke("workbench:cron-snapshot"),
  createCronPlan: (input) => invoke("workbench:create-cron-plan", input),
  editCronPlan: (input) => invoke("workbench:edit-cron-plan", input),
  enableCronPlan: (input) => invoke("workbench:enable-cron-plan", input),
  runCronPlan: (input) => invoke("workbench:run-cron-plan", input),
  cancelCronPending: (id) => invoke("workbench:cancel-cron-pending", id),
  deleteCronPlan: (id) => invoke("workbench:delete-cron-plan", id),
  state: () => invoke("workbench:state"),
  snapshot: () => invoke("workbench:snapshot"),
  chooseDirectory: () => invoke("workbench:choose-directory"),
  knowledgeList: (input) => invoke("workbench:knowledge-list", input),
  knowledgeDocument: (id) => invoke("workbench:knowledge-document", id),
  createKnowledgeDocument: (input) => invoke("workbench:create-knowledge-document", input),
  saveKnowledgeDocument: (input) => invoke("workbench:save-knowledge-document", input),
  agentDocuments: (id) => invoke("workbench:agent-documents", id),
  saveAgentDocument: (input) => invoke("workbench:save-agent-document", input),
  createAgent: (input) => invoke("workbench:create-agent", input),
  createConversation: (input) => invoke("workbench:create-conversation", input),
  changeDirectory: (input) => invoke("workbench:change-directory", input),
  sendMessage: (input) => invoke("workbench:send-message", input),
  steerMessage: (input) => invoke("workbench:steer-message", input),
  cancelExecution: (id) => invoke("workbench:cancel-execution", id),
  reconcileExecution: (id) => invoke("workbench:reconcile-execution", id),
  respond: (input) => invoke("workbench:respond", input),
  requestQuit: () => invoke("workbench:quit"),
  onRuntimeEvent: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, data: RuntimeEventEnvelope) => listener(data);
    ipcRenderer.on("workbench:runtime-event", handler);
    return () => {
      ipcRenderer.removeListener("workbench:runtime-event", handler);
    };
  },
  onState: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, data: DesktopState) => listener(data);
    ipcRenderer.on("workbench:state-event", handler);
    return () => {
      ipcRenderer.removeListener("workbench:state-event", handler);
    };
  },
};
contextBridge.exposeInMainWorld("workbench", Object.freeze(bridge));
