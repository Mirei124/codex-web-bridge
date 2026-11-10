import { contextBridge, ipcRenderer } from "electron";
import type { DesktopBridge, DesktopState } from "@cwb/desktop-contracts";
import type { RuntimeEventEnvelope } from "@cwb/runtime-core";
const bridge: DesktopBridge = {
  state: () => ipcRenderer.invoke("workbench:state"),
  snapshot: () => ipcRenderer.invoke("workbench:snapshot"),
  chooseDirectory: () => ipcRenderer.invoke("workbench:choose-directory"),
  createAgent: (input) => ipcRenderer.invoke("workbench:create-agent", input),
  createConversation: (input) => ipcRenderer.invoke("workbench:create-conversation", input),
  sendMessage: (input) => ipcRenderer.invoke("workbench:send-message", input),
  cancelExecution: (id) => ipcRenderer.invoke("workbench:cancel-execution", id),
  reconcileExecution: (id) => ipcRenderer.invoke("workbench:reconcile-execution", id),
  respond: (input) => ipcRenderer.invoke("workbench:respond", input),
  requestQuit: () => ipcRenderer.invoke("workbench:quit"),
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
