import { operationError } from "./operation-errors.js";
import { contextBridge, ipcRenderer } from "electron";
import type { DesktopBridge, DesktopState } from "@cwb/desktop-contracts";
import type { RuntimeEventEnvelope } from "@cwb/runtime-core";
async function invoke<T>(channel: string, input?: unknown): Promise<T> {
  const result = (await ipcRenderer.invoke(channel, input)) as {
    ok: boolean;
    value?: T;
    message?: string;
    statusCode?: number;
  };
  if (!result.ok) throw operationError(result.message ?? "操作失败，请重试", result.statusCode);
  return result.value as T;
}
const bridge: DesktopBridge = {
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
