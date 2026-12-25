import { fixedConversationDirectoryMessage } from "@cwb/runtime-core";
import { remoteExecutionPreferencesInput } from "./execution-preferences-policy.js";
import { remoteConversationInput } from "./remote-conversation-policy.js";
import { isConversationTraceQuery } from "@cwb/runtime-core";
import { remoteCronInput } from "./remote-cron-policy.js";
import { remoteEngineInput } from "./remote-engine-policy.js";
import {
  remoteAgentDocumentsInput,
  remoteAgentDocumentSaveInput,
  remoteAgentMemoryUndoInput,
} from "./remote-agent-documents-policy.js";
import { remoteLibraryInput } from "./remote-library-policy.js";
import type { DesktopState } from "@cwb/desktop-contracts";
import type { RemoteDirectorySelection } from "@cwb/runtime-core";
import type { WorkbenchApiClient as RuntimeHost } from "./api-client.js";
import {
  remoteHostId,
  remoteHistoryInput,
  remoteStopInput,
  remoteStopReviewInput,
  remoteBootstrapInput,
  remoteBootstrapProbeInput,
  remotePreviewInput,
  remoteConfirmInput,
  remoteConnectionInput,
  remoteLifecycleInput,
  remoteTargetInput,
  remoteMutationInput,
  remoteProjectTargetInput,
  remoteProjectMutationInput,
} from "./remote-policy.js";
/** Installed only through main's trusted top-frame IPC wrapper. Native capabilities never cross purposes. */
export function registerRemoteHandlers(
  handle: (channel: string, action: (value: unknown) => unknown) => void,
  host: RuntimeHost,
  chooseIdentity: () => Promise<string | undefined>,
  onDirectorySelected?: (selection: RemoteDirectorySelection) => void,
  identities = new Set<string>(),
) {
  handle("workbench:remote-conversation-execution-preferences", (value) =>
    host.remoteConversationExecutionPreferences(
      remoteExecutionPreferencesInput(value, "remoteConversationExecutionPreferences"),
    ),
  );
  handle("workbench:save-remote-conversation-execution-preferences", (value) =>
    host.saveRemoteConversationExecutionPreferences(
      remoteExecutionPreferencesInput(value, "saveRemoteConversationExecutionPreferences"),
    ),
  );
  handle("workbench:remote-execution-preferences-receipt", (value) =>
    host.remoteExecutionPreferencesReceipt(remoteExecutionPreferencesInput(value, "remoteExecutionPreferencesReceipt")),
  );
  handle("workbench:remote-workbench-preferences", (value) =>
    host.remoteWorkbenchPreferences(remoteConversationInput(value, "remoteWorkbenchPreferences")),
  );
  handle("workbench:save-remote-workbench-preferences", (value) =>
    host.saveRemoteWorkbenchPreferences(remoteConversationInput(value, "saveRemoteWorkbenchPreferences")),
  );
  handle("workbench:start-remote-conversation", (value) =>
    host.startRemoteConversation(remoteConversationInput(value, "startRemoteConversation")),
  );
  handle("workbench:remote-conversation-start-receipt", (value) =>
    host.remoteConversationStartReceipt(remoteConversationInput(value, "remoteConversationStartReceipt")),
  );
  handle("workbench:move-remote-conversation-project", (value) =>
    host.moveRemoteConversationProject(remoteConversationInput(value, "moveRemoteConversationProject")),
  );
  handle("workbench:rename-remote-conversation", (value) =>
    host.renameRemoteConversation(remoteConversationInput(value, "renameRemoteConversation")),
  );
  handle("workbench:remote-cron-run-details", (value) =>
    host.remoteCronRunDetails(remoteCronInput(value, "remoteCronRunDetails")),
  );
  handle("workbench:remote-cron-snapshot", (value) =>
    host.remoteCronSnapshot(remoteCronInput(value, "remoteCronSnapshot")),
  );
  handle("workbench:remote-cron-manual-receipt", (value) =>
    host.remoteCronManualReceipt(remoteCronInput(value, "remoteCronManualReceipt")),
  );
  handle("workbench:create-remote-cron-plan", (value) =>
    host.createRemoteCronPlan(remoteCronInput(value, "createRemoteCronPlan")),
  );
  handle("workbench:update-remote-cron-plan", (value) =>
    host.updateRemoteCronPlan(remoteCronInput(value, "updateRemoteCronPlan")),
  );
  handle("workbench:enable-remote-cron-plan", (value) =>
    host.enableRemoteCronPlan(remoteCronInput(value, "enableRemoteCronPlan")),
  );
  handle("workbench:run-remote-cron-plan", (value) =>
    host.runRemoteCronPlan(remoteCronInput(value, "runRemoteCronPlan")),
  );
  handle("workbench:stop-remote-cron-bash", (value) =>
    host.stopRemoteCronBash(remoteCronInput(value, "stopRemoteCronBash")),
  );
  handle("workbench:cancel-remote-cron-pending", (value) =>
    host.cancelRemoteCronPending(remoteCronInput(value, "cancelRemoteCronPending")),
  );
  handle("workbench:remove-remote-cron-plan", (value) =>
    host.removeRemoteCronPlan(remoteCronInput(value, "removeRemoteCronPlan")),
  );
  handle("workbench:remote-engine-sources", (value) =>
    host.remoteEngineSources(remoteEngineInput(value, "remoteEngineSources")),
  );
  handle("workbench:select-remote-engine-source", (value) =>
    host.selectRemoteEngineSource(remoteEngineInput(value, "selectRemoteEngineSource")),
  );
  handle("workbench:preview-remote-engine-import", (value) =>
    host.previewRemoteEngineImport(remoteEngineInput(value, "previewRemoteEngineImport")),
  );
  handle("workbench:preview-remote-engine-auth-import", (value) =>
    host.previewRemoteEngineAuthImport(remoteEngineInput(value, "previewRemoteEngineAuthImport")),
  );
  handle("workbench:remote-engine-import-receipt", (value) =>
    host.remoteEngineImportReceipt(remoteEngineInput(value, "remoteEngineImportReceipt")),
  );
  handle("workbench:update-remote-engine-configuration", (value) =>
    host.updateRemoteEngineConfiguration(remoteEngineInput(value, "updateRemoteEngineConfiguration")),
  );
  handle("workbench:remove-remote-engine-configuration", (value) =>
    host.removeRemoteEngineConfiguration(remoteEngineInput(value, "removeRemoteEngineConfiguration")),
  );
  handle("workbench:confirm-remote-engine-import", (value) =>
    host.confirmRemoteEngineImport(remoteEngineInput(value, "confirmRemoteEngineImport")),
  );
  handle("workbench:confirm-remote-engine-auth-import", (value) =>
    host.confirmRemoteEngineAuthImport(remoteEngineInput(value, "confirmRemoteEngineAuthImport")),
  );
  handle("workbench:remote-agent-documents", (value) => host.remoteAgentDocuments(remoteAgentDocumentsInput(value)));
  handle("workbench:undo-remote-agent-memory", (value) =>
    host.undoRemoteAgentMemory(remoteAgentMemoryUndoInput(value)),
  );
  handle("workbench:save-remote-agent-document", (value) =>
    host.saveRemoteAgentDocument(remoteAgentDocumentSaveInput(value)),
  );
  handle("workbench:remote-skills", (value) => host.remoteSkills(remoteLibraryInput(value, "remoteSkills")));
  handle("workbench:remote-native-resource-discovery", (value) =>
    host.remoteNativeResourceDiscovery(remoteLibraryInput(value, "remoteNativeResourceDiscovery")),
  );
  handle("workbench:preview-remote-mcp-import", (value) =>
    host.previewRemoteMcpImport(remoteEngineInput(value, "previewRemoteMcpImport")),
  );
  handle("workbench:confirm-remote-mcp-import", (value) =>
    host.confirmRemoteMcpImport(remoteEngineInput(value, "confirmRemoteMcpImport")),
  );
  handle("workbench:remote-mcp-import-records", (value) =>
    host.remoteMcpImportRecords(remoteEngineInput(value, "remoteMcpImportRecords")),
  );
  handle("workbench:remote-mcp-import-receipt", (value) =>
    host.remoteMcpImportReceipt(remoteEngineInput(value, "remoteMcpImportReceipt")),
  );
  handle("workbench:remote-mcp-details", (value) =>
    host.remoteMcpDetails(remoteLibraryInput(value, "remoteMcpDetails")),
  );
  handle("workbench:test-remote-mcp", (value) => host.testRemoteMcp(remoteLibraryInput(value, "testRemoteMcp")));
  handle("workbench:remote-mcp", (value) => host.remoteMcp(remoteLibraryInput(value, "remoteMcp")));
  handle("workbench:remote-skill-source", (value) =>
    host.remoteSkillSource(remoteLibraryInput(value, "remoteSkillSource")),
  );
  handle("workbench:remote-agent-resources", (value) =>
    host.remoteAgentResources(remoteLibraryInput(value, "remoteAgentResources")),
  );
  handle("workbench:remote-knowledge-list", (value) =>
    host.remoteKnowledgeList(remoteLibraryInput(value, "remoteKnowledgeList")),
  );
  handle("workbench:remote-knowledge-history", (value) =>
    host.remoteKnowledgeHistory(remoteLibraryInput(value, "remoteKnowledgeHistory")),
  );
  handle("workbench:mutate-remote-knowledge-history", (value) =>
    host.mutateRemoteKnowledgeHistory(remoteLibraryInput(value, "mutateRemoteKnowledgeHistory")),
  );
  handle("workbench:remote-knowledge-document", (value) =>
    host.remoteKnowledgeDocument(remoteLibraryInput(value, "remoteKnowledgeDocument")),
  );
  handle("workbench:select-remote-skill-directory", (value) =>
    host.selectRemoteSkillDirectory(remoteLibraryInput(value, "selectRemoteSkillDirectory")),
  );
  handle("workbench:create-remote-skill", (value) =>
    host.createRemoteSkill(remoteLibraryInput(value, "createRemoteSkill")),
  );
  handle("workbench:update-remote-skill", (value) =>
    host.updateRemoteSkill(remoteLibraryInput(value, "updateRemoteSkill")),
  );
  handle("workbench:restore-remote-discovered-skill", (value) =>
    host.restoreRemoteDiscoveredSkill(remoteLibraryInput(value, "restoreRemoteDiscoveredSkill")),
  );
  handle("workbench:remove-remote-skill", (value) =>
    host.removeRemoteSkill(remoteLibraryInput(value, "removeRemoteSkill")),
  );
  handle("workbench:create-remote-mcp", (value) => host.createRemoteMcp(remoteLibraryInput(value, "createRemoteMcp")));
  handle("workbench:update-remote-mcp", (value) => host.updateRemoteMcp(remoteLibraryInput(value, "updateRemoteMcp")));
  handle("workbench:remove-remote-mcp", (value) => host.removeRemoteMcp(remoteLibraryInput(value, "removeRemoteMcp")));
  handle("workbench:select-remote-agent-resources", (value) =>
    host.selectRemoteAgentResources(remoteLibraryInput(value, "selectRemoteAgentResources")),
  );
  handle("workbench:create-remote-knowledge", (value) =>
    host.createRemoteKnowledge(remoteLibraryInput(value, "createRemoteKnowledge")),
  );
  handle("workbench:pin-remote-knowledge", (value) =>
    host.pinRemoteKnowledge(remoteLibraryInput(value, "pinRemoteKnowledge")),
  );
  handle("workbench:save-remote-knowledge", (value) =>
    host.saveRemoteKnowledge(remoteLibraryInput(value, "saveRemoteKnowledge")),
  );
  handle("workbench:remote-projects", (value) => host.remoteProjects(remoteProjectTargetInput(value, "list")));
  handle("workbench:remote-project", (value) => host.remoteProject(remoteProjectTargetInput(value, "project")));
  handle("workbench:remote-project-operation", (value) =>
    host.remoteProjectOperation(remoteProjectTargetInput(value, "operation")),
  );
  handle("workbench:create-remote-project", (value) =>
    host.createRemoteProject(remoteProjectMutationInput(value, "create")),
  );
  handle("workbench:update-remote-project", (value) =>
    host.updateRemoteProject(remoteProjectMutationInput(value, "update")),
  );
  const bootstrapPreviews = new Map<string, { fingerprint: string; expiresAt: number }>();
  const previews = new Map<string, { fingerprint: string; expiresAt: number }>();
  let sourceGeneration = 0;
  const onState = (state: DesktopState) => {
    if (state.status !== "ready") {
      sourceGeneration++;
      identities.clear();
      previews.clear();
      bootstrapPreviews.clear();
    }
  };
  host.on?.("state", onState);
  handle("workbench:choose-ssh-identity-file", async () => {
    const generation = sourceGeneration;
    const path = await chooseIdentity();
    if (generation !== sourceGeneration)
      throw Object.assign(Error("主 Server 连接已变化，请重新选择身份来源。"), { statusCode: 409 });
    if (path) identities.add(path);
    return path;
  });
  handle("workbench:preview-remote-bootstrap", async (value) => {
    const generation = sourceGeneration,
      result = await host.previewRemoteBootstrap(remoteBootstrapInput(value, identities));
    if (generation !== sourceGeneration)
      throw Object.assign(Error("主 Server 连接已变化，请重新核对指纹。"), { statusCode: 409 });
    for (const [id, entry] of bootstrapPreviews) if (entry.expiresAt <= Date.now()) bootstrapPreviews.delete(id);
    if (bootstrapPreviews.size >= 100) throw Object.assign(Error("待确认探测过多。"), { statusCode: 429 });
    bootstrapPreviews.set(result.challengeId, {
      fingerprint: result.fingerprint,
      expiresAt: Date.parse(result.expiresAt),
    });
    return result;
  });
  handle("workbench:probe-remote-bootstrap", async (value) => {
    const input = remoteBootstrapProbeInput(value),
      preview = bootstrapPreviews.get(input.challengeId),
      generation = sourceGeneration;
    if (!preview || preview.expiresAt <= Date.now() || preview.fingerprint !== input.fingerprint)
      throw Object.assign(Error("请在当前客户端核对探测指纹。"), { statusCode: 409 });
    bootstrapPreviews.delete(input.challengeId);
    const result = await host.probeRemoteBootstrap(input);
    if (generation !== sourceGeneration)
      throw Object.assign(Error("主 Server 连接已变化，探测结果已失效。"), { statusCode: 409 });
    return result;
  });
  handle("workbench:connect-direct-remote-host", (value) =>
    host.connectDirectRemoteHost(value as Parameters<typeof host.connectDirectRemoteHost>[0]),
  );
  handle("workbench:remote-hosts", () => host.remoteHosts());
  handle("workbench:preview-remote-host", async (value) => {
    const generation = sourceGeneration;
    const input = remotePreviewInput(value, identities),
      result = await host.previewRemoteHost(input);
    if (generation !== sourceGeneration)
      throw Object.assign(Error("主 Server 连接已变化，请重新预览指纹。"), { statusCode: 409 });
    for (const [id, preview] of previews) if (preview.expiresAt < Date.now()) previews.delete(id);
    previews.set(result.previewId, { fingerprint: result.fingerprint, expiresAt: Date.parse(result.expiresAt) });
    return result;
  });
  handle("workbench:confirm-remote-host", (value) => {
    const input = remoteConfirmInput(value),
      preview = previews.get(input.previewId);
    if (!preview || preview.expiresAt <= Date.now() || preview.fingerprint !== input.fingerprint)
      throw Object.assign(new Error("请先在当前窗口预览并确认 SSH 主机指纹。"), { statusCode: 400 });
    return host.confirmRemoteHost(input);
  });
  handle("workbench:connect-remote-host", (value) => host.connectRemoteHost(remoteConnectionInput(value)));
  handle("workbench:disconnect-remote-host", (value) => host.disconnectRemoteHost(remoteHostId(value)));
  handle("workbench:remote-device-history", (value) => host.remoteDeviceHistory(remoteHistoryInput(value)));
  handle("workbench:remove-remote-registration", (value) => host.removeRemoteRegistration(remoteHostId(value)));
  handle("workbench:preview-remote-stop", (value) => host.previewRemoteStop(remoteStopInput(value)));
  handle("workbench:review-remote-stop", (value) => host.reviewRemoteStop(remoteStopReviewInput(value)));
  handle("workbench:remote-host-state", (value) => host.remoteHostState(remoteHostId(value)));
  handle("workbench:remote-host-operations", (value) => host.remoteHostOperations(remoteHostId(value)));
  handle("workbench:start-remote-host", (value) => host.startRemoteHost(remoteLifecycleInput(value)));
  handle("workbench:stop-remote-host", (value) => host.stopRemoteHost(remoteLifecycleInput(value, true)));
  handle("workbench:remote-snapshot", (value) => host.remoteSnapshot(remoteTargetInput(value, "snapshot")));
  handle("workbench:remote-directory-list", (value) =>
    host.remoteDirectoryList(remoteTargetInput(value, "directories")),
  );
  handle("workbench:select-remote-directory", async (value) => {
    const target = remoteTargetInput(value, "select"),
      selection = await host.selectRemoteDirectory(target);
    if (
      selection.hostId !== target.hostId ||
      selection.instanceId !== target.instanceId ||
      !Number.isFinite(Date.parse(selection.expiresAt))
    )
      throw Object.assign(new Error("远端目录选择回执不匹配。"), { statusCode: 502 });
    onDirectorySelected?.(selection);
    return selection;
  });
  handle("workbench:remote-engine-configurations", (value) =>
    host.remoteEngineConfigurations(remoteTargetInput(value, "profiles")),
  );
  handle("workbench:remote-agent-engine-configuration", (value) =>
    host.remoteAgentEngineConfiguration(remoteTargetInput(value, "binding")),
  );
  handle("workbench:remote-conversation-traces", (value) => {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw Object.assign(Error("远端轨迹参数无效。"), { statusCode: 400 });
    const { hostId, instanceId, ...query } = value as Record<string, unknown>;
    remoteTargetInput({ hostId, instanceId }, "snapshot");
    if (!isConversationTraceQuery(query)) throw Object.assign(Error("轨迹读取参数无效。"), { statusCode: 400 });
    return host.remoteConversationTraces({ hostId: hostId as string, instanceId: instanceId as string, ...query });
  });
  handle("workbench:remote-execution", (value) => host.remoteExecution(remoteTargetInput(value, "execution")));
  handle("workbench:remote-runtime-operations", (value) =>
    host.remoteRuntimeOperations(remoteTargetInput(value, "operations")),
  );
  handle("workbench:create-remote-engine-configuration", (value) =>
    host.createRemoteEngineConfiguration(remoteMutationInput(value, "profile")),
  );
  handle("workbench:set-remote-agent-paused", (value) =>
    host.setRemoteAgentPaused(remoteLibraryInput(value, "setRemoteAgentPaused")),
  );
  handle("workbench:update-remote-agent-profile", (value) =>
    host.updateRemoteAgentProfile(remoteLibraryInput(value, "updateRemoteAgentProfile")),
  );
  handle("workbench:set-remote-agent-archived", (value) =>
    host.setRemoteAgentArchived(remoteLibraryInput(value, "setRemoteAgentArchived")),
  );
  handle("workbench:create-remote-agent", (value) => host.createRemoteAgent(remoteMutationInput(value, "agent")));
  handle("workbench:select-remote-engine-configuration", (value) =>
    host.selectRemoteEngineConfiguration(remoteMutationInput(value, "binding")),
  );
  handle("workbench:create-remote-conversation", (value) =>
    host.createRemoteConversation(remoteMutationInput(value, "conversation")),
  );
  handle("workbench:change-remote-directory", (_value) => {
    throw Object.assign(Error(fixedConversationDirectoryMessage), { statusCode: 409 });
  });
  handle("workbench:send-remote-message", (value) => host.sendRemoteMessage(remoteMutationInput(value, "message")));
  handle("workbench:cancel-remote-execution", (value) =>
    host.cancelRemoteExecution(remoteMutationInput(value, "cancel")),
  );
  handle("workbench:continue-remote-configuration", (value) =>
    host.continueRemoteConfigurationConflict(remoteMutationInput(value, "reconcile")),
  );
  handle("workbench:reconcile-remote-execution", (value) =>
    host.reconcileRemoteExecution(remoteMutationInput(value, "reconcile")),
  );
  handle("workbench:steer-remote-message", (value) => host.steerRemoteMessage(remoteMutationInput(value, "steer")));
  handle("workbench:respond-remote", (value) => host.respondRemote(remoteMutationInput(value, "respond")));
  return () => {
    sourceGeneration++;
    bootstrapPreviews.clear();
    identities.clear();
    previews.clear();
    host.off?.("state", onState);
  };
}
