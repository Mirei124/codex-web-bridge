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
  workspaceScope: (input) => invoke("workbench:workspace-scope", input),
  workspaceTree: (input) => invoke("workbench:workspace-tree", input),
  workspaceFile: (input) => invoke("workbench:workspace-file", input),
  workspaceGitStatus: (input) => invoke("workbench:workspace-git-status", input),
  workspaceGitHistory: (input) => invoke("workbench:workspace-git-history", input),
  workspaceGitCommit: (input) => invoke("workbench:workspace-git-commit", input),
  workspaceGitDiff: (input) => invoke("workbench:workspace-git-diff", input),
  projects: () => invoke("workbench:projects"),
  project: (input) => invoke("workbench:project", input),
  projectOperation: (input) => invoke("workbench:project-operation", input),
  createProject: (input) => invoke("workbench:create-project", input),
  updateProject: (input) => invoke("workbench:update-project", input),
  browserPageMetadata: (input) => invoke("workbench:browser-page-metadata", input),
  browserReview: (input) => invoke("workbench:browser-review", input),
  confirmBrowserReview: (input) => invoke("workbench:confirm-browser-review", input),
  browserReviewReceipt: (input) => invoke("workbench:browser-review-receipt", input),
  browserPages: () => invoke("workbench:browser-pages"),
  browserPage: (input) => invoke("workbench:browser-page", input),
  takeOverBrowser: (input) => invoke("workbench:take-over-browser", input),
  finishBrowser: (input) => invoke("workbench:finish-browser", input),
  browserOperation: (input) => invoke("workbench:browser-operation", input),
  reconcileBrowser: (input) => invoke("workbench:reconcile-browser", input),
  selectBrowserPanel: (input) => invoke("workbench:select-browser-panel", input),
  cancelBrowserPanel: (input) => invoke("workbench:cancel-browser-panel", input),
  layoutBrowserPanel: (input) => invoke("workbench:layout-browser-panel", input),
  hideBrowserPanel: (input) => invoke("workbench:hide-browser-panel", input),
  navigateBrowserPanel: (input) => invoke("workbench:navigate-browser-panel", input),
  inspectBrowserNavigation: (input) => invoke("workbench:inspect-browser-navigation", input),

  remoteHosts: () => invoke("workbench:remote-hosts"),
  previewRemoteHost: (input) => invoke("workbench:preview-remote-host", input),
  confirmRemoteHost: (input) => invoke("workbench:confirm-remote-host", input),
  connectRemoteHost: (input) => invoke("workbench:connect-remote-host", input),
  disconnectRemoteHost: (hostId) => invoke("workbench:disconnect-remote-host", hostId),
  remoteHostState: (hostId) => invoke("workbench:remote-host-state", hostId),
  remoteHostOperations: (hostId) => invoke("workbench:remote-host-operations", hostId),
  startRemoteHost: (input) => invoke("workbench:start-remote-host", input),
  stopRemoteHost: (input) => invoke("workbench:stop-remote-host", input),
  remoteSnapshot: (input) => invoke("workbench:remote-snapshot", input),
  remoteDirectoryList: (input) => invoke("workbench:remote-directory-list", input),
  selectRemoteDirectory: (input) => invoke("workbench:select-remote-directory", input),
  remoteEngineConfigurations: (input) => invoke("workbench:remote-engine-configurations", input),
  remoteAgentEngineConfiguration: (input) => invoke("workbench:remote-agent-engine-configuration", input),
  remoteExecution: (input) => invoke("workbench:remote-execution", input),
  remoteRuntimeOperations: (input) => invoke("workbench:remote-runtime-operations", input),
  createRemoteEngineConfiguration: (input) => invoke("workbench:create-remote-engine-configuration", input),
  createRemoteAgent: (input) => invoke("workbench:create-remote-agent", input),
  selectRemoteEngineConfiguration: (input) => invoke("workbench:select-remote-engine-configuration", input),
  createRemoteConversation: (input) => invoke("workbench:create-remote-conversation", input),
  changeRemoteDirectory: (input) => invoke("workbench:change-remote-directory", input),
  sendRemoteMessage: (input) => invoke("workbench:send-remote-message", input),
  cancelRemoteExecution: (input) => invoke("workbench:cancel-remote-execution", input),
  reconcileRemoteExecution: (input) => invoke("workbench:reconcile-remote-execution", input),
  steerRemoteMessage: (input) => invoke("workbench:steer-remote-message", input),
  respondRemote: (input) => invoke("workbench:respond-remote", input),
  chooseSshIdentityFile: () => invoke("workbench:choose-ssh-identity-file"),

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
  groups: () => invoke("workbench:groups"),
  groupSnapshot: (input) => invoke("workbench:group-snapshot", input),
  createGroup: (input) => invoke("workbench:create-group", input),
  postGroupMessage: (input) => invoke("workbench:post-group-message", input),
  setGroupPaused: (input) => invoke("workbench:set-group-paused", input),
  continueGroup: (input) => invoke("workbench:continue-group", input),
  configureGroupRouting: (input) => invoke("workbench:configure-group-routing", input),
  addRemoteGroupMember: (input) => invoke("workbench:add-remote-group-member", input),
  reconcileRemoteGroupMember: (input) => invoke("workbench:reconcile-remote-group-member", input),
  engineConfigurations: () => invoke("workbench:engine-configurations"),
  previewClaudeImport: (input) => invoke("workbench:preview-claude-import", input),
  confirmClaudeImport: (id) => invoke("workbench:confirm-claude-import", id),
  previewCodexImport: (input) => invoke("workbench:preview-codex-import", input),
  previewChatgptAuthImport: (input) => invoke("workbench:preview-chatgpt-auth-import", input),
  confirmChatgptAuthImport: (input) => invoke("workbench:confirm-chatgpt-auth-import", input),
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
