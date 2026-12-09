import { knowledgeDocumentRoute } from "@cwb/runtime-core";
import { ConversationOptionsApiClient } from "./conversation-options-api-client.js";
import type { Agent, Conversation, StoredExecution } from "@cwb/runtime-core";
import type { DesktopBridge, NativeResponse, RuntimeSnapshot } from "@cwb/desktop-contracts";
/** Fixed service methods shared by trusted hosts; callers cannot supply arbitrary endpoint paths. */
export abstract class WorkbenchApiClient extends ConversationOptionsApiClient {
  protected callBrowserControl<T>(_path: string, _body?: unknown): Promise<T> {
    return Promise.reject(Object.assign(Error("浏览器人工操作仅允许可信同机 Electron 宿主。"), { statusCode: 403 }));
  }
  serverPackageSource(
    path: string,
  ): Promise<{ instanceId: string; selectionId: string; source: import("@cwb/runtime-core").ServerPackageSummary }> {
    return this.call("POST", "/server-package-sources/select", { path });
  }
  serverInstallPreview(input: {
    selectionId: string;
    target: import("@cwb/runtime-core").RemoteBootstrapTarget;
    destination: string;
  }): ReturnType<DesktopBridge["previewServerInstall"]> {
    return this.call("POST", "/server-installs/preview", input);
  }
  confirmServerInstall(
    input: Parameters<DesktopBridge["confirmServerInstall"]>[0],
  ): ReturnType<DesktopBridge["confirmServerInstall"]> {
    return this.call("POST", "/server-installs/confirm", input);
  }
  serverInstallReceipt(id: string): ReturnType<DesktopBridge["serverInstallReceipt"]> {
    return this.call<{ receipt: import("@cwb/runtime-core").ServerInstallReceipt | null }>(
      "GET",
      `/server-installs/${encodeURIComponent(id)}`,
    ).then((value) => value.receipt);
  }
  serverInstallReceipts(input?: { after?: string }): ReturnType<DesktopBridge["serverInstallReceipts"]> {
    return this.call("GET", `/server-installs${input?.after ? `?after=${encodeURIComponent(input.after)}` : ""}`);
  }
  inspectServerInstall(
    input: Parameters<DesktopBridge["inspectServerInstall"]>[0],
  ): ReturnType<DesktopBridge["inspectServerInstall"]> {
    const { requestId, ...body } = input;
    return this.call(
      "POST",
      `/server-installs/${encodeURIComponent(requestId)}/inspect`,
      body.password ? body : undefined,
    );
  }
  previewRemoteBootstrap(
    input: Parameters<DesktopBridge["previewRemoteBootstrap"]>[0],
  ): ReturnType<DesktopBridge["previewRemoteBootstrap"]> {
    return this.call("POST", "/remote-bootstrap/preview", input);
  }
  probeRemoteBootstrap(
    input: Parameters<DesktopBridge["probeRemoteBootstrap"]>[0],
  ): ReturnType<DesktopBridge["probeRemoteBootstrap"]> {
    return this.call("POST", "/remote-bootstrap/probe", input);
  }
  setupAgent(input: Parameters<DesktopBridge["setupAgent"]>[0]): ReturnType<DesktopBridge["setupAgent"]> {
    const { target, ...intent } = input;
    return target
      ? this.call("POST", `/remote-hosts/${encodeURIComponent(target.hostId)}/runtime/agent-setups`, {
          instanceId: target.instanceId,
          intent,
        })
      : this.call("POST", "/agent-setups", intent);
  }
  agentSetupReceipt(
    input: Parameters<DesktopBridge["agentSetupReceipt"]>[0],
  ): ReturnType<DesktopBridge["agentSetupReceipt"]> {
    return typeof input === "string"
      ? this.call("GET", `/agent-setups/${encodeURIComponent(input)}`)
      : this.call(
          "GET",
          `/remote-hosts/${encodeURIComponent(input.target.hostId)}/runtime/agent-setups/${encodeURIComponent(input.id)}?instanceId=${encodeURIComponent(input.target.instanceId)}`,
        );
  }
  workbenchPreferences(): ReturnType<DesktopBridge["workbenchPreferences"]> {
    return this.call("GET", "/workbench-preferences");
  }
  saveWorkbenchPreferences(
    input: Parameters<DesktopBridge["saveWorkbenchPreferences"]>[0],
  ): ReturnType<DesktopBridge["saveWorkbenchPreferences"]> {
    return this.call("POST", "/workbench-preferences", input);
  }
  remoteEngineSources(
    input: Parameters<DesktopBridge["remoteEngineSources"]>[0],
  ): ReturnType<DesktopBridge["remoteEngineSources"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    if (input.kind !== undefined) query.set("kind", String(input.kind));
    if (input.path !== undefined) query.set("path", String(input.path));
    if (input.cursor !== undefined) query.set("cursor", String(input.cursor));
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/engine-import-sources?${query}`);
  }
  selectRemoteEngineSource(
    input: Parameters<DesktopBridge["selectRemoteEngineSource"]>[0],
  ): ReturnType<DesktopBridge["selectRemoteEngineSource"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/engine-import-sources/select`, body);
  }
  previewRemoteEngineImport(
    input: Parameters<DesktopBridge["previewRemoteEngineImport"]>[0],
  ): ReturnType<DesktopBridge["previewRemoteEngineImport"]> {
    const { hostId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/engine-configurations/import-preview`,
      body,
    );
  }
  previewRemoteEngineAuthImport(
    input: Parameters<DesktopBridge["previewRemoteEngineAuthImport"]>[0],
  ): ReturnType<DesktopBridge["previewRemoteEngineAuthImport"]> {
    const { hostId, configurationId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/engine-configurations/${encodeURIComponent(configurationId)}/auth-import-preview`,
      body,
    );
  }
  remoteEngineImportReceipt(
    input: Parameters<DesktopBridge["remoteEngineImportReceipt"]>[0],
  ): ReturnType<DesktopBridge["remoteEngineImportReceipt"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    if (input.engine !== undefined) query.set("engine", String(input.engine));
    if (input.previewId !== undefined) query.set("previewId", String(input.previewId));
    if (input.configurationId !== undefined) query.set("configurationId", String(input.configurationId));
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/engine-import-receipt?${query}`);
  }
  updateRemoteEngineConfiguration(
    input: Parameters<DesktopBridge["updateRemoteEngineConfiguration"]>[0],
  ): ReturnType<DesktopBridge["updateRemoteEngineConfiguration"]> {
    const { hostId, configurationId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/engine-configurations/${encodeURIComponent(configurationId)}/edit`,
      body,
    );
  }
  removeRemoteEngineConfiguration(
    input: Parameters<DesktopBridge["removeRemoteEngineConfiguration"]>[0],
  ): ReturnType<DesktopBridge["removeRemoteEngineConfiguration"]> {
    const { hostId, configurationId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/engine-configurations/${encodeURIComponent(configurationId)}/remove`,
      body,
    );
  }
  confirmRemoteEngineImport(
    input: Parameters<DesktopBridge["confirmRemoteEngineImport"]>[0],
  ): ReturnType<DesktopBridge["confirmRemoteEngineImport"]> {
    const { hostId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/engine-configurations/import-confirm`,
      body,
    );
  }
  confirmRemoteEngineAuthImport(
    input: Parameters<DesktopBridge["confirmRemoteEngineAuthImport"]>[0],
  ): ReturnType<DesktopBridge["confirmRemoteEngineAuthImport"]> {
    const { hostId, configurationId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/engine-configurations/${encodeURIComponent(configurationId)}/auth-import-confirm`,
      body,
    );
  }
  remoteCronSnapshot(
    input: Parameters<DesktopBridge["remoteCronSnapshot"]>[0],
  ): ReturnType<DesktopBridge["remoteCronSnapshot"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/cron/snapshot?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
  remoteCronManualReceipt(
    input: Parameters<DesktopBridge["remoteCronManualReceipt"]>[0],
  ): ReturnType<DesktopBridge["remoteCronManualReceipt"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/cron/plans/${encodeURIComponent(input.planId)}/manual-requests/${encodeURIComponent(input.manualRequestId)}?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
  createRemoteCronPlan(
    input: Parameters<DesktopBridge["createRemoteCronPlan"]>[0],
  ): ReturnType<DesktopBridge["createRemoteCronPlan"]> {
    const { hostId, plan, ...rest } = input;
    const { conversationId, input: message, ...fields } = plan;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans`, {
      ...rest,
      plan: { ...fields, action: { type: "agent.message", payload: { conversationId, input: message } } },
    });
  }
  updateRemoteCronPlan(
    input: Parameters<DesktopBridge["updateRemoteCronPlan"]>[0],
  ): ReturnType<DesktopBridge["updateRemoteCronPlan"]> {
    const { hostId, planId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans/${encodeURIComponent(planId)}/edit`,
      body,
    );
  }
  enableRemoteCronPlan(
    input: Parameters<DesktopBridge["enableRemoteCronPlan"]>[0],
  ): ReturnType<DesktopBridge["enableRemoteCronPlan"]> {
    const { hostId, planId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans/${encodeURIComponent(planId)}/enabled`,
      body,
    );
  }
  runRemoteCronPlan(
    input: Parameters<DesktopBridge["runRemoteCronPlan"]>[0],
  ): ReturnType<DesktopBridge["runRemoteCronPlan"]> {
    const { hostId, planId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans/${encodeURIComponent(planId)}/run`,
      body,
    );
  }
  cancelRemoteCronPending(
    input: Parameters<DesktopBridge["cancelRemoteCronPending"]>[0],
  ): ReturnType<DesktopBridge["cancelRemoteCronPending"]> {
    const { hostId, planId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans/${encodeURIComponent(planId)}/cancel-pending`,
      body,
    );
  }
  removeRemoteCronPlan(
    input: Parameters<DesktopBridge["removeRemoteCronPlan"]>[0],
  ): ReturnType<DesktopBridge["removeRemoteCronPlan"]> {
    const { hostId, planId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans/${encodeURIComponent(planId)}/remove`,
      body,
    );
  }
  remoteAgentDocuments(
    input: Parameters<DesktopBridge["remoteAgentDocuments"]>[0],
  ): ReturnType<DesktopBridge["remoteAgentDocuments"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/agents/${encodeURIComponent(input.agentId)}/documents?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
  saveRemoteAgentDocument(
    input: Parameters<DesktopBridge["saveRemoteAgentDocument"]>[0],
  ): ReturnType<DesktopBridge["saveRemoteAgentDocument"]> {
    const { hostId, agentId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/agents/${encodeURIComponent(agentId)}/documents`,
      body,
    );
  }
  remoteSkills(input: Parameters<DesktopBridge["remoteSkills"]>[0]): ReturnType<DesktopBridge["remoteSkills"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/resources/skills?${query}`);
  }
  remoteMcpDetails(
    input: Parameters<DesktopBridge["remoteMcpDetails"]>[0],
  ): ReturnType<DesktopBridge["remoteMcpDetails"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/resources/mcp/${encodeURIComponent(input.resourceId)}/details?${query}`,
    );
  }
  testRemoteMcp(input: Parameters<DesktopBridge["testRemoteMcp"]>[0]): ReturnType<DesktopBridge["testRemoteMcp"]> {
    const { hostId, resourceId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/resources/mcp/${encodeURIComponent(resourceId)}/test`,
      body,
    );
  }
  remoteMcp(input: Parameters<DesktopBridge["remoteMcp"]>[0]): ReturnType<DesktopBridge["remoteMcp"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/resources/mcp?${query}`);
  }
  remoteSkillSource(
    input: Parameters<DesktopBridge["remoteSkillSource"]>[0],
  ): ReturnType<DesktopBridge["remoteSkillSource"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/resources/skills/${encodeURIComponent(input.resourceId)}/source?${query}`,
    );
  }
  remoteAgentResources(
    input: Parameters<DesktopBridge["remoteAgentResources"]>[0],
  ): ReturnType<DesktopBridge["remoteAgentResources"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/agents/${encodeURIComponent(input.agentId)}/resources?${query}`,
    );
  }
  remoteKnowledgeList(
    input: Parameters<DesktopBridge["remoteKnowledgeList"]>[0],
  ): ReturnType<DesktopBridge["remoteKnowledgeList"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    for (const key of ["query", "offset", "limit", "folder", "conversationId"] as const)
      if (input[key] !== undefined) query.set(key, String(input[key]));
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/knowledge/documents?${query}`);
  }
  remoteKnowledgeDocument(
    input: Parameters<DesktopBridge["remoteKnowledgeDocument"]>[0],
  ): ReturnType<DesktopBridge["remoteKnowledgeDocument"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime${knowledgeDocumentRoute(input.documentId, query)}`,
    );
  }
  selectRemoteSkillDirectory(
    input: Parameters<DesktopBridge["selectRemoteSkillDirectory"]>[0],
  ): ReturnType<DesktopBridge["selectRemoteSkillDirectory"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/skills/select`, body);
  }
  createRemoteSkill(
    input: Parameters<DesktopBridge["createRemoteSkill"]>[0],
  ): ReturnType<DesktopBridge["createRemoteSkill"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/resources/skills`, body);
  }
  updateRemoteSkill(
    input: Parameters<DesktopBridge["updateRemoteSkill"]>[0],
  ): ReturnType<DesktopBridge["updateRemoteSkill"]> {
    const { hostId, resourceId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/resources/skills/${encodeURIComponent(resourceId)}/edit`,
      body,
    );
  }
  restoreRemoteDiscoveredSkill(
    input: Parameters<DesktopBridge["restoreRemoteDiscoveredSkill"]>[0],
  ): ReturnType<DesktopBridge["restoreRemoteDiscoveredSkill"]> {
    const { hostId, resourceId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/resources/native-discovery/skills/${encodeURIComponent(resourceId)}/restore`,
      body,
    );
  }
  removeRemoteSkill(
    input: Parameters<DesktopBridge["removeRemoteSkill"]>[0],
  ): ReturnType<DesktopBridge["removeRemoteSkill"]> {
    const { hostId, resourceId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/resources/skills/${encodeURIComponent(resourceId)}/remove`,
      body,
    );
  }
  createRemoteMcp(
    input: Parameters<DesktopBridge["createRemoteMcp"]>[0],
  ): ReturnType<DesktopBridge["createRemoteMcp"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/resources/mcp`, body);
  }
  updateRemoteMcp(
    input: Parameters<DesktopBridge["updateRemoteMcp"]>[0],
  ): ReturnType<DesktopBridge["updateRemoteMcp"]> {
    const { hostId, resourceId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/resources/mcp/${encodeURIComponent(resourceId)}/edit`,
      body,
    );
  }
  removeRemoteMcp(
    input: Parameters<DesktopBridge["removeRemoteMcp"]>[0],
  ): ReturnType<DesktopBridge["removeRemoteMcp"]> {
    const { hostId, resourceId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/resources/mcp/${encodeURIComponent(resourceId)}/remove`,
      body,
    );
  }
  selectRemoteAgentResources(
    input: Parameters<DesktopBridge["selectRemoteAgentResources"]>[0],
  ): ReturnType<DesktopBridge["selectRemoteAgentResources"]> {
    const { hostId, agentId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/agents/${encodeURIComponent(agentId)}/resources`,
      body,
    );
  }
  pinRemoteKnowledge(
    input: Parameters<DesktopBridge["pinRemoteKnowledge"]>[0],
  ): ReturnType<DesktopBridge["pinRemoteKnowledge"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/knowledge/pins`, body);
  }
  createRemoteKnowledge(
    input: Parameters<DesktopBridge["createRemoteKnowledge"]>[0],
  ): ReturnType<DesktopBridge["createRemoteKnowledge"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/knowledge/documents`, body);
  }
  saveRemoteKnowledge(
    input: Parameters<DesktopBridge["saveRemoteKnowledge"]>[0],
  ): ReturnType<DesktopBridge["saveRemoteKnowledge"]> {
    const { hostId, documentId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime${knowledgeDocumentRoute(documentId)}`,
      body,
    );
  }
  remoteProjects(input: Parameters<DesktopBridge["remoteProjects"]>[0]): ReturnType<DesktopBridge["remoteProjects"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/projects?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
  remoteProject(input: Parameters<DesktopBridge["remoteProject"]>[0]): ReturnType<DesktopBridge["remoteProject"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/projects/${encodeURIComponent(input.projectId)}?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
  remoteProjectOperation(
    input: Parameters<DesktopBridge["remoteProjectOperation"]>[0],
  ): ReturnType<DesktopBridge["remoteProjectOperation"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/projects/operations/${encodeURIComponent(input.requestId)}?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
  createRemoteProject(
    input: Parameters<DesktopBridge["createRemoteProject"]>[0],
  ): ReturnType<DesktopBridge["createRemoteProject"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/projects`, body);
  }
  updateRemoteProject(
    input: Parameters<DesktopBridge["updateRemoteProject"]>[0],
  ): ReturnType<DesktopBridge["updateRemoteProject"]> {
    const { hostId, projectId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/projects/${encodeURIComponent(projectId)}`,
      body,
    );
  }
  remoteWorkbenchPreferences(
    input: Parameters<DesktopBridge["remoteWorkbenchPreferences"]>[0],
  ): ReturnType<DesktopBridge["remoteWorkbenchPreferences"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/workbench-preferences?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
  saveRemoteWorkbenchPreferences(
    input: Parameters<DesktopBridge["saveRemoteWorkbenchPreferences"]>[0],
  ): ReturnType<DesktopBridge["saveRemoteWorkbenchPreferences"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/workbench-preferences`, body);
  }
  renameRemoteConversation(
    input: Parameters<DesktopBridge["renameRemoteConversation"]>[0],
  ): ReturnType<DesktopBridge["renameRemoteConversation"]> {
    const { hostId, conversationId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/conversations/${encodeURIComponent(conversationId)}/title`,
      body,
    );
  }
  remoteHosts(): ReturnType<DesktopBridge["remoteHosts"]> {
    return this.call("GET", "/remote-hosts");
  }
  previewRemoteHost(
    input: Parameters<DesktopBridge["previewRemoteHost"]>[0],
  ): ReturnType<DesktopBridge["previewRemoteHost"]> {
    return this.call("POST", "/remote-hosts/preview", input);
  }
  confirmRemoteHost(
    input: Parameters<DesktopBridge["confirmRemoteHost"]>[0],
  ): ReturnType<DesktopBridge["confirmRemoteHost"]> {
    return this.call("POST", "/remote-hosts/confirm", input);
  }
  remoteHostState(hostId: string): ReturnType<DesktopBridge["remoteHostState"]> {
    return this.call("GET", `/remote-hosts/${encodeURIComponent(hostId)}/state`);
  }
  remoteHostOperations(hostId: string): ReturnType<DesktopBridge["remoteHostOperations"]> {
    return this.call("GET", `/remote-hosts/${encodeURIComponent(hostId)}/operations`);
  }
  disconnectRemoteHost(hostId: string): ReturnType<DesktopBridge["disconnectRemoteHost"]> {
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/disconnect`);
  }
  connectRemoteHost(
    input: Parameters<DesktopBridge["connectRemoteHost"]>[0],
  ): ReturnType<DesktopBridge["connectRemoteHost"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/connect`, body);
  }
  startRemoteHost(
    input: Parameters<DesktopBridge["startRemoteHost"]>[0],
  ): ReturnType<DesktopBridge["startRemoteHost"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/start`, body);
  }
  stopRemoteHost(input: Parameters<DesktopBridge["stopRemoteHost"]>[0]): ReturnType<DesktopBridge["stopRemoteHost"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/stop`, body);
  }
  remoteSnapshot(input: Parameters<DesktopBridge["remoteSnapshot"]>[0]): ReturnType<DesktopBridge["remoteSnapshot"]> {
    const query = new URLSearchParams();
    if (input.instanceId !== undefined) query.set("instanceId", input.instanceId);
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/snapshot?${query}`);
  }
  remoteDirectoryList(
    input: Parameters<DesktopBridge["remoteDirectoryList"]>[0],
  ): ReturnType<DesktopBridge["remoteDirectoryList"]> {
    const query = new URLSearchParams();
    if (input.instanceId !== undefined) query.set("instanceId", input.instanceId);
    for (const key of ["path", "cursor"] as const) if (input[key] !== undefined) query.set(key, input[key]);
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/directories?${query}`);
  }
  remoteEngineConfigurations(
    input: Parameters<DesktopBridge["remoteEngineConfigurations"]>[0],
  ): ReturnType<DesktopBridge["remoteEngineConfigurations"]> {
    const query = new URLSearchParams();
    if (input.instanceId !== undefined) query.set("instanceId", input.instanceId);
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/engine-configurations?${query}`);
  }
  remoteAgentEngineConfiguration(
    input: Parameters<DesktopBridge["remoteAgentEngineConfiguration"]>[0],
  ): ReturnType<DesktopBridge["remoteAgentEngineConfiguration"]> {
    const query = new URLSearchParams();
    if (input.instanceId !== undefined) query.set("instanceId", input.instanceId);
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/agents/${encodeURIComponent(input.agentId)}/engine-configuration?${query}`,
    );
  }
  remoteExecution(
    input: Parameters<DesktopBridge["remoteExecution"]>[0],
  ): ReturnType<DesktopBridge["remoteExecution"]> {
    const query = new URLSearchParams();
    if (input.instanceId !== undefined) query.set("instanceId", input.instanceId);
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/executions/${encodeURIComponent(input.executionId)}?${query}`,
    );
  }
  remoteRuntimeOperations(
    input: Parameters<DesktopBridge["remoteRuntimeOperations"]>[0],
  ): ReturnType<DesktopBridge["remoteRuntimeOperations"]> {
    const query = new URLSearchParams();
    if (input.instanceId !== undefined) query.set("instanceId", input.instanceId);
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/operations?${query}`);
  }
  selectRemoteDirectory(
    input: Parameters<DesktopBridge["selectRemoteDirectory"]>[0],
  ): ReturnType<DesktopBridge["selectRemoteDirectory"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/directories/select`, body);
  }
  createRemoteEngineConfiguration(
    input: Parameters<DesktopBridge["createRemoteEngineConfiguration"]>[0],
  ): ReturnType<DesktopBridge["createRemoteEngineConfiguration"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/engine-configurations`, body);
  }
  setRemoteAgentPaused(
    input: Parameters<DesktopBridge["setRemoteAgentPaused"]>[0],
  ): ReturnType<DesktopBridge["setRemoteAgentPaused"]> {
    const { hostId, agentId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/agents/${encodeURIComponent(agentId)}/pause`,
      body,
    );
  }
  setRemoteAgentArchived(
    input: Parameters<DesktopBridge["setRemoteAgentArchived"]>[0],
  ): ReturnType<DesktopBridge["setRemoteAgentArchived"]> {
    const { hostId, agentId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/agents/${encodeURIComponent(agentId)}/archive`,
      body,
    );
  }
  createRemoteAgent(
    input: Parameters<DesktopBridge["createRemoteAgent"]>[0],
  ): ReturnType<DesktopBridge["createRemoteAgent"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/agents`, body);
  }
  selectRemoteEngineConfiguration(
    input: Parameters<DesktopBridge["selectRemoteEngineConfiguration"]>[0],
  ): ReturnType<DesktopBridge["selectRemoteEngineConfiguration"]> {
    const { hostId, agentId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/agents/${encodeURIComponent(agentId)}/engine-configuration`,
      body,
    );
  }
  createRemoteConversation(
    input: Parameters<DesktopBridge["createRemoteConversation"]>[0],
  ): ReturnType<DesktopBridge["createRemoteConversation"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/conversations`, body);
  }
  changeRemoteDirectory(
    input: Parameters<DesktopBridge["changeRemoteDirectory"]>[0],
  ): ReturnType<DesktopBridge["changeRemoteDirectory"]> {
    const { hostId, conversationId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/conversations/${encodeURIComponent(conversationId)}/directory`,
      body,
    );
  }
  sendRemoteMessage(
    input: Parameters<DesktopBridge["sendRemoteMessage"]>[0],
  ): ReturnType<DesktopBridge["sendRemoteMessage"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/executions`, body);
  }
  cancelRemoteExecution(
    input: Parameters<DesktopBridge["cancelRemoteExecution"]>[0],
  ): ReturnType<DesktopBridge["cancelRemoteExecution"]> {
    const { hostId, executionId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/executions/${encodeURIComponent(executionId)}/cancel`,
      body,
    );
  }
  reconcileRemoteExecution(
    input: Parameters<DesktopBridge["reconcileRemoteExecution"]>[0],
  ): ReturnType<DesktopBridge["reconcileRemoteExecution"]> {
    const { hostId, executionId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/executions/${encodeURIComponent(executionId)}/reconcile`,
      body,
    );
  }
  continueRemoteConfigurationConflict(
    input: Parameters<DesktopBridge["continueRemoteConfigurationConflict"]>[0],
  ): ReturnType<DesktopBridge["continueRemoteConfigurationConflict"]> {
    const { hostId, executionId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/executions/${encodeURIComponent(executionId)}/continue-configuration`,
      body,
    );
  }
  steerRemoteMessage(
    input: Parameters<DesktopBridge["steerRemoteMessage"]>[0],
  ): ReturnType<DesktopBridge["steerRemoteMessage"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/steering`, body);
  }
  respondRemote(input: Parameters<DesktopBridge["respondRemote"]>[0]): ReturnType<DesktopBridge["respondRemote"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/requests/respond`, body);
  }

  browserReview(agentId: string): ReturnType<DesktopBridge["browserReview"]> {
    return this.call("GET", `/browsers/agents/${encodeURIComponent(agentId)}/review`);
  }
  confirmBrowserReview(
    input: Parameters<DesktopBridge["confirmBrowserReview"]>[0],
  ): ReturnType<DesktopBridge["confirmBrowserReview"]> {
    const { agentId, ...body } = input;
    return this.callBrowserControl(`/browsers/agents/${encodeURIComponent(agentId)}/review-confirmations`, body);
  }
  browserReviewReceipt(id: string): ReturnType<DesktopBridge["browserReviewReceipt"]> {
    return this.call("GET", `/browsers/review-confirmations/${encodeURIComponent(id)}`);
  }
  browserPages(): ReturnType<DesktopBridge["browserPages"]> {
    return this.call("GET", "/browsers");
  }
  browserPage(agentId: string): ReturnType<DesktopBridge["browserPage"]> {
    return this.call("GET", `/browsers/agents/${encodeURIComponent(agentId)}`);
  }
  browserOperation(id: string): ReturnType<DesktopBridge["browserOperation"]> {
    return this.call("GET", `/browsers/operations/${encodeURIComponent(id)}`);
  }
  takeOverBrowser(
    input: Parameters<DesktopBridge["takeOverBrowser"]>[0],
  ): ReturnType<DesktopBridge["takeOverBrowser"]> {
    const { agentId, ...body } = input;
    return this.callBrowserControl(`/browsers/agents/${encodeURIComponent(agentId)}/takeovers`, body);
  }
  controlBrowserHumanSession(
    input: Parameters<DesktopBridge["controlBrowserHumanSession"]>[0],
  ): ReturnType<DesktopBridge["controlBrowserHumanSession"]> {
    const { agentId, ...body } = input;
    return this.callBrowserControl(`/browsers/agents/${encodeURIComponent(agentId)}/human-sessions/control`, body);
  }
  finishBrowser(input: Parameters<DesktopBridge["finishBrowser"]>[0]): ReturnType<DesktopBridge["finishBrowser"]> {
    const { agentId, takeoverId, ...body } = input;
    return this.callBrowserControl(
      `/browsers/agents/${encodeURIComponent(agentId)}/takeovers/${encodeURIComponent(takeoverId)}/finish`,
      body,
    );
  }
  reconcileBrowser(
    input: Parameters<DesktopBridge["reconcileBrowser"]>[0],
  ): ReturnType<DesktopBridge["reconcileBrowser"]> {
    return this.callBrowserControl(
      `/browsers/agents/${encodeURIComponent(input.agentId)}/operations/${encodeURIComponent(input.id)}/reconcile`,
    );
  }
  snapshot(): Promise<RuntimeSnapshot> {
    return this.call("GET", "/snapshot");
  }
  groups(): ReturnType<DesktopBridge["groups"]> {
    return this.call("GET", "/groups");
  }
  groupSnapshot(id: string): ReturnType<DesktopBridge["groupSnapshot"]> {
    return this.call("GET", `/groups/${encodeURIComponent(id)}/snapshot`);
  }
  createGroup(input: Parameters<DesktopBridge["createGroup"]>[0]): ReturnType<DesktopBridge["createGroup"]> {
    return this.call("POST", "/groups", input);
  }
  postGroupMessage(
    input: Parameters<DesktopBridge["postGroupMessage"]>[0],
  ): ReturnType<DesktopBridge["postGroupMessage"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/messages`, body);
  }
  setGroupPaused(input: Parameters<DesktopBridge["setGroupPaused"]>[0]): ReturnType<DesktopBridge["setGroupPaused"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/paused`, body);
  }
  continueGroup(input: Parameters<DesktopBridge["continueGroup"]>[0]): ReturnType<DesktopBridge["continueGroup"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/continue`, body);
  }
  configureGroupRouting(
    input: Parameters<DesktopBridge["configureGroupRouting"]>[0],
  ): ReturnType<DesktopBridge["configureGroupRouting"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/routing`, body);
  }
  addRemoteGroupMember(
    input: Parameters<DesktopBridge["addRemoteGroupMember"]>[0],
  ): ReturnType<DesktopBridge["addRemoteGroupMember"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/remote-members`, body);
  }
  reconcileRemoteGroupMember(
    input: Parameters<DesktopBridge["reconcileRemoteGroupMember"]>[0],
  ): ReturnType<DesktopBridge["reconcileRemoteGroupMember"]> {
    return this.call(
      "POST",
      `/groups/${encodeURIComponent(input.groupId)}/members/${encodeURIComponent(input.memberId)}/reconcile`,
    );
  }
  engineImportReceipt(
    input: Parameters<DesktopBridge["engineImportReceipt"]>[0],
  ): ReturnType<DesktopBridge["engineImportReceipt"]> {
    const prefix = `/engine-configurations/${input.engine}`;
    return this.call(
      "GET",
      input.configurationId
        ? `${prefix}/${encodeURIComponent(input.configurationId)}/auth-import-receipts/${encodeURIComponent(input.previewId)}`
        : `${prefix}/import-receipts/${encodeURIComponent(input.previewId)}`,
    );
  }
  engineConfigurations(): ReturnType<DesktopBridge["engineConfigurations"]> {
    return this.call("GET", "/engine-configurations");
  }
  skillResources(): ReturnType<DesktopBridge["skillResources"]> {
    return this.call("GET", "/resources/skills");
  }
  skillSource(id: string): ReturnType<DesktopBridge["skillSource"]> {
    return this.call("GET", `/resources/skills/${encodeURIComponent(id)}/source`);
  }
  createSkillResource(
    input: Parameters<DesktopBridge["createSkillResource"]>[0],
  ): ReturnType<DesktopBridge["createSkillResource"]> {
    return this.call("POST", "/resources/skills", input);
  }
  updateSkillResource(
    input: Parameters<DesktopBridge["updateSkillResource"]>[0],
  ): ReturnType<DesktopBridge["updateSkillResource"]> {
    const { id, ...body } = input;
    return this.call("POST", `/resources/skills/${encodeURIComponent(id)}/edit`, body);
  }
  async restoreDiscoveredSkill(id: string): Promise<void> {
    await this.call("POST", `/resources/native-discovery/skills/${encodeURIComponent(id)}/restore`);
  }
  async deleteSkillResource(id: string, agentIds?: readonly string[]): Promise<void> {
    const path = `/resources/skills/${encodeURIComponent(id)}`;
    if (agentIds === undefined) await this.call("DELETE", path);
    else await this.call("POST", path + "/remove", { agentIds });
  }
  previewNativeMcpImport(
    input: Parameters<DesktopBridge["previewNativeMcpImport"]>[0],
  ): ReturnType<DesktopBridge["previewNativeMcpImport"]> {
    return this.call("POST", "/resources/mcp-imports/preview", input);
  }
  confirmNativeMcpImport(id: string): ReturnType<DesktopBridge["confirmNativeMcpImport"]> {
    return this.call("POST", `/resources/mcp-imports/${encodeURIComponent(id)}/confirm`);
  }
  nativeMcpImportRecords(): ReturnType<DesktopBridge["nativeMcpImportRecords"]> {
    return this.call("GET", "/resources/mcp-imports");
  }
  remoteMcpImportRecords(
    input: Parameters<DesktopBridge["remoteMcpImportRecords"]>[0],
  ): ReturnType<DesktopBridge["remoteMcpImportRecords"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/resources/mcp-imports?${query}`);
  }
  nativeMcpImportReceipt(id: string): ReturnType<DesktopBridge["nativeMcpImportReceipt"]> {
    return this.call("GET", `/resources/mcp-imports/${encodeURIComponent(id)}`);
  }
  previewRemoteMcpImport(
    input: Parameters<DesktopBridge["previewRemoteMcpImport"]>[0],
  ): ReturnType<DesktopBridge["previewRemoteMcpImport"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/resources/mcp-imports/preview`, body);
  }
  confirmRemoteMcpImport(
    input: Parameters<DesktopBridge["confirmRemoteMcpImport"]>[0],
  ): ReturnType<DesktopBridge["confirmRemoteMcpImport"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/resources/mcp-imports/confirm`, body);
  }
  remoteMcpImportReceipt(
    input: Parameters<DesktopBridge["remoteMcpImportReceipt"]>[0],
  ): ReturnType<DesktopBridge["remoteMcpImportReceipt"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/resources/mcp-imports/${encodeURIComponent(input.previewId)}?${query}`,
    );
  }
  nativeResourceDiscovery(): ReturnType<DesktopBridge["nativeResourceDiscovery"]> {
    return this.call("GET", "/resources/native-discovery");
  }
  remoteNativeResourceDiscovery(
    input: Parameters<DesktopBridge["remoteNativeResourceDiscovery"]>[0],
  ): ReturnType<DesktopBridge["remoteNativeResourceDiscovery"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/resources/native-discovery?${query}`,
    );
  }
  mcpDetails(id: string): ReturnType<DesktopBridge["mcpDetails"]> {
    return this.call("GET", `/resources/mcp/${encodeURIComponent(id)}/details`);
  }
  testMcp(input: Parameters<DesktopBridge["testMcp"]>[0]): ReturnType<DesktopBridge["testMcp"]> {
    return this.call("POST", `/resources/mcp/${encodeURIComponent(input.id)}/test`, {
      expectedRevision: input.expectedRevision,
    });
  }
  mcpResources(): ReturnType<DesktopBridge["mcpResources"]> {
    return this.call("GET", "/resources/mcp");
  }
  createMcpResource(
    input: Parameters<DesktopBridge["createMcpResource"]>[0],
  ): ReturnType<DesktopBridge["createMcpResource"]> {
    return this.call("POST", "/resources/mcp", input);
  }
  updateMcpResource(
    input: Parameters<DesktopBridge["updateMcpResource"]>[0],
  ): ReturnType<DesktopBridge["updateMcpResource"]> {
    const { id, ...body } = input;
    return this.call("POST", `/resources/mcp/${encodeURIComponent(id)}/edit`, body);
  }
  async deleteMcpResource(id: string, agentIds?: readonly string[]): Promise<void> {
    const path = `/resources/mcp/${encodeURIComponent(id)}`;
    if (agentIds === undefined) await this.call("DELETE", path);
    else await this.call("POST", path + "/remove", { agentIds });
  }
  agentResources(id: string): ReturnType<DesktopBridge["agentResources"]> {
    return this.call("GET", `/agents/${encodeURIComponent(id)}/resources`);
  }
  selectAgentResources(
    input: Parameters<DesktopBridge["selectAgentResources"]>[0],
  ): ReturnType<DesktopBridge["selectAgentResources"]> {
    const { agentId, ...body } = input;
    return this.call("POST", `/agents/${encodeURIComponent(agentId)}/resources`, body);
  }
  previewClaudeImport(
    input: Parameters<DesktopBridge["previewClaudeImport"]>[0],
  ): ReturnType<DesktopBridge["previewClaudeImport"]> {
    return this.call("POST", "/engine-configurations/claude/import-preview", input);
  }
  confirmClaudeImport(previewId: string): ReturnType<DesktopBridge["confirmClaudeImport"]> {
    return this.call("POST", "/engine-configurations/claude/import-confirm", { previewId });
  }
  previewCodexImport(
    input: Parameters<DesktopBridge["previewCodexImport"]>[0],
  ): ReturnType<DesktopBridge["previewCodexImport"]> {
    return this.call("POST", "/engine-configurations/codex/import-preview", input);
  }
  confirmCodexImport(previewId: string): ReturnType<DesktopBridge["confirmCodexImport"]> {
    return this.call("POST", "/engine-configurations/codex/import-confirm", { previewId });
  }
  previewChatgptAuthImport(
    input: Parameters<DesktopBridge["previewChatgptAuthImport"]>[0],
  ): ReturnType<DesktopBridge["previewChatgptAuthImport"]> {
    const { id, ...body } = input;
    return this.call("POST", `/engine-configurations/codex/${encodeURIComponent(id)}/auth-import-preview`, body);
  }
  confirmChatgptAuthImport(
    input: Parameters<DesktopBridge["confirmChatgptAuthImport"]>[0],
  ): ReturnType<DesktopBridge["confirmChatgptAuthImport"]> {
    return this.call("POST", `/engine-configurations/codex/${encodeURIComponent(input.id)}/auth-import-confirm`, {
      previewId: input.previewId,
    });
  }
  createEngineConfiguration(
    input: Parameters<DesktopBridge["createEngineConfiguration"]>[0],
  ): ReturnType<DesktopBridge["createEngineConfiguration"]> {
    const { engine = "codex", ...body } = input;
    return this.call("POST", `/engine-configurations/${engine}`, body);
  }
  updateEngineConfiguration(
    input: Parameters<DesktopBridge["updateEngineConfiguration"]>[0],
  ): ReturnType<DesktopBridge["updateEngineConfiguration"]> {
    const { id, engine = "codex", ...body } = input;
    return this.call("POST", `/engine-configurations/${engine}/${encodeURIComponent(id)}`, body);
  }
  engineDiagnostics(
    input: Parameters<DesktopBridge["engineDiagnostics"]>[0],
  ): ReturnType<DesktopBridge["engineDiagnostics"]> {
    const { target, command } = input;
    if (!target) return this.call(command ? "POST" : "GET", "/engine-diagnostics", command);
    const path = `/remote-hosts/${encodeURIComponent(target.hostId)}/runtime/engine-diagnostics`;
    return command
      ? this.call("POST", path, { instanceId: target.instanceId, command })
      : this.call("GET", `${path}?instanceId=${encodeURIComponent(target.instanceId)}`);
  }
  async deleteEngineConfiguration(input: Parameters<DesktopBridge["deleteEngineConfiguration"]>[0]): Promise<void> {
    const { id, engine } = typeof input === "string" ? { id: input, engine: "codex" } : input;
    await this.call("DELETE", `/engine-configurations/${engine}/${encodeURIComponent(id)}`);
  }
  agentEngineConfiguration(id: string): ReturnType<DesktopBridge["agentEngineConfiguration"]> {
    return this.call("GET", `/agents/${encodeURIComponent(id)}/engine-configuration`);
  }
  selectAgentEngineConfiguration(
    input: Parameters<DesktopBridge["selectAgentEngineConfiguration"]>[0],
  ): ReturnType<DesktopBridge["selectAgentEngineConfiguration"]> {
    return this.call("POST", `/agents/${encodeURIComponent(input.agentId)}/engine-configuration`, {
      configurationId: input.configurationId,
    });
  }
  cronManualReceipt(
    input: Parameters<DesktopBridge["cronManualReceipt"]>[0],
  ): ReturnType<DesktopBridge["cronManualReceipt"]> {
    return this.call(
      "GET",
      `/cron/plans/${encodeURIComponent(input.id)}/manual-requests/${encodeURIComponent(input.requestId)}`,
    );
  }
  cronSnapshot(): ReturnType<DesktopBridge["cronSnapshot"]> {
    return this.call("GET", "/cron/snapshot");
  }
  createCronPlan(input: Parameters<DesktopBridge["createCronPlan"]>[0]): ReturnType<DesktopBridge["createCronPlan"]> {
    return this.call("POST", "/cron/plans", {
      id: input.id,
      name: input.name,
      expression: input.expression,
      action: { type: "agent.message", payload: { conversationId: input.conversationId, input: input.input } },
    });
  }
  editCronPlan(input: Parameters<DesktopBridge["editCronPlan"]>[0]): ReturnType<DesktopBridge["editCronPlan"]> {
    const { id, ...body } = input;
    return this.call("POST", `/cron/plans/${encodeURIComponent(id)}/edit`, body);
  }
  enableCronPlan(input: Parameters<DesktopBridge["enableCronPlan"]>[0]): ReturnType<DesktopBridge["enableCronPlan"]> {
    return this.call("POST", `/cron/plans/${encodeURIComponent(input.id)}/enabled`, { enabled: input.enabled });
  }
  runCronPlan(input: Parameters<DesktopBridge["runCronPlan"]>[0]): ReturnType<DesktopBridge["runCronPlan"]> {
    return this.call("POST", `/cron/plans/${encodeURIComponent(input.id)}/run`, { requestId: input.requestId });
  }
  async cancelCronPending(input: Parameters<DesktopBridge["cancelCronPending"]>[0]): Promise<void> {
    await this.call("POST", `/cron/plans/${encodeURIComponent(input.id)}/cancel-pending`, { runId: input.runId });
  }
  async deleteCronPlan(id: string): Promise<void> {
    await this.call("DELETE", `/cron/plans/${encodeURIComponent(id)}`);
  }
  knowledgeList(input: Parameters<DesktopBridge["knowledgeList"]>[0] = {}): ReturnType<DesktopBridge["knowledgeList"]> {
    const query = new URLSearchParams();
    if (input?.folder !== undefined) query.set("folder", input.folder);
    if (input?.conversationId !== undefined) query.set("conversationId", input.conversationId);
    if (input?.query !== undefined) query.set("query", input.query);
    if (input?.offset !== undefined) query.set("offset", String(input.offset));
    if (input?.limit !== undefined) query.set("limit", String(input.limit));
    return this.call("GET", `/knowledge/documents?${query}`);
  }
  pinKnowledgeDocument(
    input: Parameters<DesktopBridge["pinKnowledgeDocument"]>[0],
  ): ReturnType<DesktopBridge["pinKnowledgeDocument"]> {
    return this.call("POST", "/knowledge/pins", input);
  }
  knowledgeDocument(id: string): ReturnType<DesktopBridge["knowledgeDocument"]> {
    return this.call("GET", knowledgeDocumentRoute(id));
  }
  createKnowledgeDocument(
    input: Parameters<DesktopBridge["createKnowledgeDocument"]>[0],
  ): ReturnType<DesktopBridge["createKnowledgeDocument"]> {
    return this.call("POST", "/knowledge/documents", input);
  }
  saveKnowledgeDocument(
    input: Parameters<DesktopBridge["saveKnowledgeDocument"]>[0],
  ): ReturnType<DesktopBridge["saveKnowledgeDocument"]> {
    return this.call("POST", knowledgeDocumentRoute(input.id), {
      expectedHash: input.expectedHash,
      text: input.text,
    });
  }
  agentDocuments(agentId: string): ReturnType<DesktopBridge["agentDocuments"]> {
    return this.call("GET", `/agents/${encodeURIComponent(agentId)}/documents`);
  }
  saveAgentDocument(
    input: Parameters<DesktopBridge["saveAgentDocument"]>[0],
  ): ReturnType<DesktopBridge["saveAgentDocument"]> {
    return this.call("POST", `/agents/${encodeURIComponent(input.agentId)}/documents/${input.field}`, {
      expectedHash: input.expectedHash,
      text: input.text,
    });
  }
  setAgentPaused(input: Parameters<DesktopBridge["setAgentPaused"]>[0]): ReturnType<DesktopBridge["setAgentPaused"]> {
    return this.call("POST", `/agents/${encodeURIComponent(input.agentId)}/pause`, { paused: input.paused });
  }
  setAgentArchived(
    input: Parameters<DesktopBridge["setAgentArchived"]>[0],
  ): ReturnType<DesktopBridge["setAgentArchived"]> {
    return this.call("POST", `/agents/${encodeURIComponent(input.agentId)}/archive`, { archived: input.archived });
  }
  createAgent(input: { id: string; engine: "codex" | "claude"; name?: string }): Promise<Agent> {
    return this.call("POST", "/agents", input);
  }
  private workspacePath(
    input: { conversationId: string; remote?: { hostId: string; instanceId: string } },
    suffix: string,
    query: Record<string, string | number | undefined> = {},
  ): string {
    const params = new URLSearchParams();
    if (input.remote) params.set("instanceId", input.remote.instanceId);
    for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value));
    const prefix = input.remote ? `/remote-hosts/${encodeURIComponent(input.remote.hostId)}/runtime` : "";
    return `${prefix}/workspaces/${encodeURIComponent(input.conversationId)}${suffix}${params.size ? `?${params}` : ""}`;
  }
  workspaceEvents(
    input: Parameters<DesktopBridge["workspaceEvents"]>[0],
  ): ReturnType<DesktopBridge["workspaceEvents"]> {
    return this.call(
      "GET",
      this.workspacePath(input, "/events", { scopeId: input.scopeId, after: input.after, limit: input.limit }),
    );
  }
  workspaceScope(input: Parameters<DesktopBridge["workspaceScope"]>[0]): ReturnType<DesktopBridge["workspaceScope"]> {
    return this.call("GET", this.workspacePath(input, "", {}));
  }
  workspaceTree(input: Parameters<DesktopBridge["workspaceTree"]>[0]): ReturnType<DesktopBridge["workspaceTree"]> {
    return this.call(
      "GET",
      this.workspacePath(input, "/tree", { scopeId: input.scopeId, path: input.path, cursor: input.cursor }),
    );
  }
  workspaceSearchPaths(
    input: Parameters<DesktopBridge["workspaceSearchPaths"]>[0],
  ): ReturnType<DesktopBridge["workspaceSearchPaths"]> {
    return this.call("GET", this.workspacePath(input, "/paths", { scopeId: input.scopeId, query: input.query }));
  }
  workspaceFile(input: Parameters<DesktopBridge["workspaceFile"]>[0]): ReturnType<DesktopBridge["workspaceFile"]> {
    return this.call("GET", this.workspacePath(input, "/file", { scopeId: input.scopeId, path: input.path }));
  }
  workspaceGitStatus(
    input: Parameters<DesktopBridge["workspaceGitStatus"]>[0],
  ): ReturnType<DesktopBridge["workspaceGitStatus"]> {
    return this.call("GET", this.workspacePath(input, "/git", { scopeId: input.scopeId, gitScope: input.gitScope }));
  }
  workspaceGitHistory(
    input: Parameters<DesktopBridge["workspaceGitHistory"]>[0],
  ): ReturnType<DesktopBridge["workspaceGitHistory"]> {
    return this.call(
      "GET",
      this.workspacePath(input, "/git/history", {
        scopeId: input.scopeId,
        gitScope: input.gitScope,
        offset: input.offset,
      }),
    );
  }
  workspaceGitCommit(
    input: Parameters<DesktopBridge["workspaceGitCommit"]>[0],
  ): ReturnType<DesktopBridge["workspaceGitCommit"]> {
    return this.call(
      "GET",
      this.workspacePath(input, "/git/commit", {
        scopeId: input.scopeId,
        gitScope: input.gitScope,
        commit: input.commit,
      }),
    );
  }
  workspaceGitDiff(
    input: Parameters<DesktopBridge["workspaceGitDiff"]>[0],
  ): ReturnType<DesktopBridge["workspaceGitDiff"]> {
    return this.call(
      "GET",
      this.workspacePath(input, "/git/diff", {
        scopeId: input.scopeId,
        gitScope: input.gitScope,
        path: input.path,
        kind: input.kind,
        commit: input.commit,
      }),
    );
  }
  projects(): ReturnType<DesktopBridge["projects"]> {
    return this.call("GET", "/projects");
  }
  project(id: string): ReturnType<DesktopBridge["project"]> {
    return this.call("GET", `/projects/${encodeURIComponent(id)}`);
  }
  projectOperation(id: string): ReturnType<DesktopBridge["projectOperation"]> {
    return this.call("GET", `/projects/operations/${encodeURIComponent(id)}`);
  }
  createProject(input: Parameters<DesktopBridge["createProject"]>[0]): ReturnType<DesktopBridge["createProject"]> {
    return this.call("POST", "/projects", input);
  }
  updateProject(input: Parameters<DesktopBridge["updateProject"]>[0]): ReturnType<DesktopBridge["updateProject"]> {
    const { id, ...body } = input;
    return this.call("POST", `/projects/${encodeURIComponent(id)}`, body);
  }
  createConversation(input: Parameters<DesktopBridge["createConversation"]>[0]): Promise<Conversation> {
    return this.call("POST", "/conversations", input);
  }
  changeDirectory(input: { conversationId: string; cwd: string }): Promise<Conversation> {
    return this.call("POST", `/conversations/${encodeURIComponent(input.conversationId)}/directory`, {
      cwd: input.cwd,
    });
  }
  sendMessage(input: Parameters<DesktopBridge["sendMessage"]>[0]): Promise<StoredExecution> {
    return this.call("POST", "/executions", input);
  }
  steerMessage(input: Parameters<DesktopBridge["steerMessage"]>[0]): ReturnType<DesktopBridge["steerMessage"]> {
    return this.call("POST", "/steering", input);
  }
  cancelExecution(id: string): Promise<StoredExecution> {
    return this.call("POST", `/executions/${encodeURIComponent(id)}/cancel`);
  }
  reconcileExecution(id: string): Promise<StoredExecution> {
    return this.call("POST", `/executions/${encodeURIComponent(id)}/reconcile`);
  }
  continueConfigurationConflict(id: string): Promise<StoredExecution> {
    return this.call("POST", `/executions/${encodeURIComponent(id)}/continue-configuration`);
  }
  async respond(input: NativeResponse): Promise<void> {
    await this.call("POST", "/requests/respond", input);
  }

  async primarySourceRequest(method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
    return this.call(method, path, body);
  }
}
