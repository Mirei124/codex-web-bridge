import { realpath, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { isNativeBridgeCapability, isNativeSessionBridgeInput, nativeHistoryId } from "@cwb/runtime-core";
import { agentMemoryUndoInput } from "./remote-agent-documents-policy.js";
import { isConversationProjectInput } from "@cwb/runtime-core";
import { fixedConversationDirectoryMessage } from "@cwb/runtime-core";
import { executionPreferencesInput } from "./execution-preferences-policy.js";
import { registerServerInstallHandlers } from "./server-install-handlers.js";
import { isConversationTraceQuery, isMarkConversationRead } from "@cwb/runtime-core";
import { agentSetupInput, agentSetupReceiptInput } from "./agent-setup-policy.js";
import {
  conversationStartInput,
  conversationTitleInput,
  firstConversationPathSearchInput,
} from "./conversation-start-policy.js";
import { PrimarySources } from "./primary-sources.js";
import { registerRemoteHandlers } from "./remote-handlers.js";
import { remoteTargetInput } from "./remote-policy.js";
import type { WorkbenchApiClient } from "./api-client.js";
import {
  hasLocalPrimaryServer,
  previewAddressKind,
  type DesktopState,
  type PrimarySourcePurpose,
} from "@cwb/desktop-contracts";
import type { RemoteDirectorySelection } from "@cwb/runtime-core";
import { isNativeMcpImportPreview, isNativeMcpImportReceipt, isNativeMcpImportRecords } from "@cwb/runtime-core";
import { conversationImageUploadInput, conversationImageHistoryInput } from "./conversation-image-policy.js";
import { workspaceInput } from "./workspace-policy.js";
import {
  groupId,
  groupSidebarInput,
  groupProfileInput,
  groupDeliveryInput,
  groupPathSearchInput,
  groupPathTargetsInput,
  groupSteeringInput,
  createGroupInput,
  manageGroupMemberInput,
  groupMessageInput,
  groupImageTarget,
  groupImageUpload,
  groupPauseInput,
  groupContinueInput,
  groupRoutingInput,
  remoteGroupMemberInput,
  groupMemberInput,
} from "./group-policy.js";
import {
  engineImportReceiptInput,
  agentInput,
  agentPauseInput,
  agentArchiveInput,
  agentProfileInput,
  engineConfigurationId,
  engineConfigurationInput,
  engineDiagnosticInput,
  engineFileKind,
  claudeImportInput,
  engineConfigurationTarget,
  nativeImportInput,
  chatgptAuthImportInput,
  chatgptAuthConfirmationInput,
  nativeImportPreviewId,
  agentEngineConfigurationInput,
  cronPlanInput,
  cronPendingInput,
  cronRunDetailsInput,
  cronEnabledInput,
  cronRunInput,
  knowledgeDocumentId,
  knowledgeHistoryInput,
  knowledgeListInput,
  knowledgePinInput,
  knowledgeWriteInput,
  agentDocumentInput,
  conversationInput,
  executionId,
  messageInput,
  responseInput,
  steeringInput,
} from "./bridge-policy.js";
import { createProjectInput, updateProjectInput } from "./project-policy.js";
import {
  mcpResourceInput,
  skillResourceInput,
  resourceSelectionInput,
  skillRemovalInput,
  mcpTestInput,
} from "./resource-policy.js";
export function createWorkbenchBroker(options: {
  host: WorkbenchApiClient & { state(): DesktopState };
  choose?: (purpose: PrimarySourcePurpose) => Promise<string | undefined>;
  openPreviewAddress?: (address: string) => Promise<void>;
  openSkillFolder?: (directory: string) => Promise<void>;
  quit(): unknown;
}) {
  const { host } = options;
  const actions = new Map<string, (value: unknown) => unknown>();
  const handle = (channel: string, action: (value: unknown) => unknown) => {
    if (actions.has(channel)) throw Error("Duplicate fixed workbench operation");
    actions.set(channel, action);
  };
  const choose = (purpose: PrimarySourcePurpose) => {
    if (host.state().ownership === "attached" || !options.choose)
      throw Object.assign(Error("请选择主 Server 上的执行设备来源。"), { statusCode: 400 });
    return options.choose(purpose);
  };
  const groupRemoteSelections = new Map<string, RemoteDirectorySelection>();
  const selectedDirectories = new Set<string>();
  const selectedServerPackages = new Set<string>();
  const selectedSkillDirectories = new Set<string>();
  const selectedCodexMcp = new Set<string>(),
    selectedClaudeMcp = new Set<string>(),
    authorizedMcpPreviews = new Set<string>();
  const selectedNativeConfigs = new Set<string>(),
    selectedNativeAuthFiles = new Set<string>(),
    authorizedImportPreviews = new Set<string>(),
    authorizedChatgptPreviews = new Map<string, string>();
  const selectedClaudeConfigs = new Set<string>(),
    authorizedClaudePreviews = new Set<string>(),
    selectedSshIdentities = new Set<string>();
  const sources = new PrimarySources(
    () => host.state(),
    (method, path, body) => host.primarySourceRequest(method, path, body),
    {
      cwd: selectedDirectories,
      "server-package": selectedServerPackages,
      skill: selectedSkillDirectories,
      "codex-config": selectedNativeConfigs,
      "codex-auth": selectedNativeAuthFiles,
      "claude-config": selectedClaudeConfigs,
      "ssh-identity": selectedSshIdentities,
      "codex-mcp": selectedCodexMcp,
      "claude-mcp": selectedClaudeMcp,
    },
  );
  const disposeInstalls = registerServerInstallHandlers(
    handle,
    host,
    sources,
    selectedServerPackages,
    selectedSshIdentities,
    choose,
  );
  const onState = (state: DesktopState) => {
    if (state.status !== "ready") {
      sources.invalidate();
      disposeInstalls.invalidate();
      authorizedImportPreviews.clear();
      authorizedChatgptPreviews.clear();
      authorizedClaudePreviews.clear();
      authorizedMcpPreviews.clear();
      groupRemoteSelections.clear();
    }
  };
  host.on("state", onState);
  // Public browser projections never expose native presentation or local control authority.
  handle("workbench:browser-pages", (value) => {
    if (value !== undefined) throw Object.assign(Error("浏览器列表不接受参数。"), { statusCode: 400 });
    return host.browserPages();
  });
  handle("workbench:browser-page", (value) => host.browserPage(executionId(value)));
  handle("workbench:browser-review", (value) => host.browserReview(executionId(value)));
  handle("workbench:browser-operation", (value) => host.browserOperation(executionId(value)));
  handle("workbench:browser-review-receipt", (value) => host.browserReviewReceipt(executionId(value)));
  handle("workbench:primary-source-list", (value) => sources.list(value));
  handle("workbench:select-primary-source", (value) => sources.select(value));
  const disposeRemotes = registerRemoteHandlers(
    handle,
    host,
    () => choose("ssh-identity"),
    (selection) => {
      for (const [id, value] of groupRemoteSelections)
        if (Date.parse(value.expiresAt) <= Date.now()) groupRemoteSelections.delete(id);
      if (groupRemoteSelections.size >= 200) groupRemoteSelections.delete(groupRemoteSelections.keys().next().value!);
      groupRemoteSelections.set(selection.selectionId, selection);
    },
    selectedSshIdentities,
  );
  handle("workbench:state", () => host.state());
  handle("workbench:conversation-traces", (value) => {
    if (!isConversationTraceQuery(value)) throw Object.assign(Error("轨迹读取参数无效。"), { statusCode: 400 });
    return host.conversationTraces(value);
  });
  handle("workbench:snapshot", () => host.snapshot());
  handle("workbench:mark-conversation-read", (value) => {
    const invalid = () => Object.assign(Error("会话已读位置无效。"), { statusCode: 400 });
    if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
    const { target, ...position } = value as Record<string, unknown>;
    if (!isMarkConversationRead(position)) throw invalid();
    return host.markConversationRead(
      target === undefined ? position : { ...position, target: remoteTargetInput(target, "snapshot") },
    );
  });
  handle("workbench:setup-agent", (value) => host.setupAgent(agentSetupInput(value)));
  handle("workbench:agent-setup-receipt", (value) => host.agentSetupReceipt(agentSetupReceiptInput(value)));
  handle("workbench:search-first-conversation-paths", async (value) => {
    const check = sources.capture();
    const input = firstConversationPathSearchInput(value);
    if ("cwd" in input && !selectedDirectories.has(input.cwd)) {
      const { preferences } = await host.workbenchPreferences();
      if (
        input.cwd !== preferences.defaultCwd &&
        !(await host.projects()).some((project) => !project.archived && project.cwd === input.cwd)
      )
        throw Object.assign(Error("请先选择该设备的工作目录。"), { statusCode: 400 });
    }
    check();
    const result = await host.searchFirstConversationPaths(input);
    check();
    return result;
  });
  handle("workbench:start-conversation", (value) =>
    host.startConversation(conversationStartInput(value, selectedDirectories)),
  );
  handle("workbench:conversation-execution-preferences", (value) =>
    host.conversationExecutionPreferences(executionId(value)),
  );
  handle("workbench:save-conversation-execution-preferences", (value) =>
    host.saveConversationExecutionPreferences(executionPreferencesInput(value)),
  );
  handle("workbench:execution-preferences-receipt", (value) => host.executionPreferencesReceipt(executionId(value)));
  handle("workbench:conversation-start-receipt", (value) => host.conversationStartReceipt(executionId(value)));
  handle("workbench:move-conversation-project", (value) => {
    if (!isConversationProjectInput(value)) throw Object.assign(Error("会话项目参数无效。"), { statusCode: 400 });
    return host.moveConversationProject(value);
  });
  handle("workbench:rename-conversation", (value) => host.renameConversation(conversationTitleInput(value)));
  handle("workbench:preferences", () => host.workbenchPreferences());
  handle("workbench:save-preferences", async (value) => {
    const check = sources.capture();
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw Object.assign(Error("默认设置参数无效"), { statusCode: 400 });
    const input = value as Parameters<typeof host.saveWorkbenchPreferences>[0];
    if (
      Object.keys(input).some(
        (key) => !["expectedRevision", "defaultAgentId", "defaultCwd", "onboardingHandled"].includes(key),
      ) ||
      !Number.isSafeInteger(input.expectedRevision) ||
      input.expectedRevision < 0 ||
      (input.defaultAgentId !== null &&
        (typeof input.defaultAgentId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(input.defaultAgentId))) ||
      typeof input.defaultCwd !== "string" ||
      !input.defaultCwd.startsWith("/") ||
      input.defaultCwd.length > 4096 ||
      /[\0\r\n]/.test(input.defaultCwd) ||
      typeof input.onboardingHandled !== "boolean"
    )
      throw Object.assign(Error("默认设置参数无效"), { statusCode: 400 });
    const current = await host.workbenchPreferences();
    check();
    if (input.defaultCwd !== current.preferences.defaultCwd && !selectedDirectories.has(input.defaultCwd))
      throw Object.assign(Error("请先通过执行设备目录选择器授权默认工作目录"), { statusCode: 400 });
    return host.saveWorkbenchPreferences(input);
  });
  handle("workbench:choose-skill-directory", async () => {
    const path = await choose("skill");
    if (path) selectedSkillDirectories.add(path);
    return path;
  });
  handle("workbench:skill-resources", () => host.skillResources());
  handle("workbench:open-preview-address", async (value) => {
    if (!options.openPreviewAddress) throw Object.assign(Error("请从当前客户端打开预览地址。"), { statusCode: 403 });
    const input = value as { address?: unknown; primaryInstanceId?: unknown } | null;
    const address = input?.address;
    const kind = typeof address === "string" && previewAddressKind(address);
    if (typeof address !== "string" || !kind || kind === "listener")
      throw Object.assign(Error("无法打开此预览地址。"), { statusCode: 400 });
    const state = host.state();
    if (
      kind === "loopback" &&
      (!input?.primaryInstanceId || input.primaryInstanceId !== state.instanceId || !hasLocalPrimaryServer(state))
    )
      throw Object.assign(Error("此地址只可在所属执行设备打开。"), { statusCode: 403 });
    await options.openPreviewAddress(address);
  });
  handle("workbench:open-skill-folder", async (value) => {
    const state = host.state();
    if (!hasLocalPrimaryServer(state) || !options.openSkillFolder)
      throw Object.assign(Error("仅本机 Electron 可打开 Skill 来源目录。"), { statusCode: 403 });
    const source = await host.skillSource(engineConfigurationId(value));
    const current = host.state();
    if (!hasLocalPrimaryServer(current) || current.instanceId !== state.instanceId)
      throw Object.assign(Error("执行设备已切换，请重新打开资源库。"), { statusCode: 409 });
    await options.openSkillFolder(source.canonicalRoot);
  });
  handle("workbench:open-native-session-directory", async (associationId) => {
    const state = host.state();
    if (!nativeHistoryId(associationId)) throw Object.assign(Error("原生会话关联无效。"), { statusCode: 400 });
    const openFolder = options.openSkillFolder;
    if (!hasLocalPrimaryServer(state) || !openFolder || !state.instanceId)
      throw Object.assign(Error("仅会话所属的本机 Electron 可打开工作目录。"), { statusCode: 403 });
    const capability = await host.nativeSession({ capability: true, instanceId: state.instanceId });
    if (!isNativeBridgeCapability(capability) || capability.instanceId !== state.instanceId)
      throw Object.assign(Error("原生会话来源不可核实。"), { statusCode: 409 });
    const target = { version: capability.version, deviceId: capability.deviceId, instanceId: capability.instanceId };
    const directory = await host.nativeSession({ request: { target, operation: "associations", input: {} } });
    const link =
      "operation" in directory && directory.operation === "associations"
        ? directory.value.entries.find((entry) => entry.id === associationId && entry.deviceId === target.deviceId)
        : undefined;
    if (!link) throw Object.assign(Error("当前设备没有此原生会话关联。"), { statusCode: 404 });
    const checked = await host.nativeSession({
      request: {
        target,
        operation: "workspaceRead",
        input: {
          associationId,
          source: { engine: link.engine, deviceId: link.deviceId, environmentId: link.environmentId },
          read: { kind: "scope" },
        },
      },
    });
    const cwd =
      "operation" in checked && checked.operation === "workspaceRead" && checked.value.kind === "scope"
        ? checked.value.result.cwd
        : undefined;
    if (
      !cwd ||
      cwd !== link.cwd ||
      !isAbsolute(cwd) ||
      (await realpath(cwd)) !== cwd ||
      !(await stat(cwd)).isDirectory()
    )
      throw Object.assign(Error("无法核实原生会话工作目录。"), { statusCode: 409 });
    const current = host.state();
    if (!hasLocalPrimaryServer(current) || current.instanceId !== state.instanceId)
      throw Object.assign(Error("执行设备已切换，请重新核对会话。"), { statusCode: 409 });
    await openFolder(cwd);
  });
  handle("workbench:skill-source", (value) => host.skillSource(engineConfigurationId(value)));
  handle("workbench:create-skill-resource", (value) =>
    host.createSkillResource(skillResourceInput(value, selectedSkillDirectories)),
  );
  handle("workbench:update-skill-resource", (value) =>
    host.updateSkillResource(skillResourceInput(value, selectedSkillDirectories, true)),
  );
  handle("workbench:restore-discovered-skill", (value) => host.restoreDiscoveredSkill(engineConfigurationId(value)));
  handle("workbench:delete-skill-resource", (value) => {
    if (typeof value === "string") return host.deleteSkillResource(engineConfigurationId(value));
    const { id, agentIds } = skillRemovalInput(value);
    return host.deleteSkillResource(id, agentIds);
  });
  handle("workbench:native-resource-discovery", () => host.nativeResourceDiscovery());
  const mcpSource = (value: unknown): "codex" | "claude" => {
    if (value !== "codex" && value !== "claude")
      throw Object.assign(Error("请选择 MCP 原生来源。"), { statusCode: 400 });
    return value;
  };
  handle("workbench:choose-native-mcp-file", async (value) => {
    const source = mcpSource(value),
      check = sources.capture(),
      path = await choose(source === "codex" ? "codex-mcp" : "claude-mcp");
    check();
    if (path) {
      const grants = source === "codex" ? selectedCodexMcp : selectedClaudeMcp;
      if (grants.size >= 200) grants.delete(grants.values().next().value!);
      grants.add(path);
    }
    return path;
  });
  handle("workbench:preview-native-mcp-import", async (value) => {
    const check = sources.capture();
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.keys(value).some((key) => !["source", "path", "json"].includes(key))
    )
      throw Object.assign(Error("MCP 来源请求无效。"), { statusCode: 400 });
    const input = value as { source?: unknown; path?: unknown; json?: unknown };
    const source = input.source === "json" ? "json" : mcpSource(input.source);
    let previewInput: import("@cwb/runtime-core").McpImportInput;
    if (source === "json") {
      if (input.path !== undefined || typeof input.json !== "string" || input.json.length > 131072)
        throw Object.assign(Error("MCP 粘贴 JSON 无效。"), { statusCode: 400 });
      previewInput = { source, json: input.json };
    } else {
      if (
        input.json !== undefined ||
        typeof input.path !== "string" ||
        !(source === "codex" ? selectedCodexMcp : selectedClaudeMcp).has(input.path)
      )
        throw Object.assign(Error("请通过专用 MCP 文件选择器授权当前执行设备来源。"), { statusCode: 400 });
      previewInput = { source, path: input.path };
    }
    if (authorizedMcpPreviews.size >= 100) throw Object.assign(Error("待确认 MCP 预览过多。"), { statusCode: 429 });
    const preview = await host.previewNativeMcpImport(previewInput);
    check();
    if (!isNativeMcpImportPreview(preview) || preview.source !== source)
      throw Object.assign(Error("MCP 预览回执无效。"), { statusCode: 502 });
    authorizedMcpPreviews.add(preview.id);
    return preview;
  });
  handle("workbench:confirm-native-mcp-import", async (value) => {
    const previewId = nativeImportPreviewId(value, authorizedMcpPreviews),
      receipt = await host.confirmNativeMcpImport(previewId);
    if (!isNativeMcpImportReceipt(receipt) || receipt.state !== "confirmed" || receipt.previewId !== previewId)
      throw Object.assign(Error("MCP 确认结果需只读核对，不能重复提交。"), { statusCode: 502 });
    return receipt;
  });
  handle("workbench:native-mcp-import-receipt", async (value) => {
    const previewId = engineConfigurationId(value),
      receipt = await host.nativeMcpImportReceipt(previewId);
    if (!isNativeMcpImportReceipt(receipt) || receipt.previewId !== previewId)
      throw Object.assign(Error("MCP 回执核对无效。"), { statusCode: 502 });
    return receipt;
  });
  handle("workbench:native-mcp-import-records", async (value) => {
    if (value !== undefined) throw Object.assign(Error("MCP 确认记录不接受参数。"), { statusCode: 400 });
    const records = await host.nativeMcpImportRecords();
    if (!isNativeMcpImportRecords(records)) throw Object.assign(Error("MCP 确认记录无效。"), { statusCode: 502 });
    return records;
  });
  handle("workbench:mcp-details", (value) => host.mcpDetails(engineConfigurationId(value)));
  handle("workbench:test-mcp", (value) => host.testMcp(mcpTestInput(value)));
  handle("workbench:mcp-resources", () => host.mcpResources());
  handle("workbench:create-mcp-resource", (value) => host.createMcpResource(mcpResourceInput(value)));
  handle("workbench:update-mcp-resource", (value) => host.updateMcpResource(mcpResourceInput(value, true)));
  handle("workbench:delete-mcp-resource", (value) => {
    if (typeof value === "string") return host.deleteMcpResource(engineConfigurationId(value));
    const { id, agentIds } = skillRemovalInput(value);
    return host.deleteMcpResource(id, agentIds);
  });
  handle("workbench:agent-resources", (value) => host.agentResources(executionId(value)));
  handle("workbench:select-agent-resources", (value) => host.selectAgentResources(resourceSelectionInput(value)));
  handle("workbench:choose-native-engine-file", async (value) => {
    const kind = engineFileKind(value);
    const path = await choose(kind === "config" ? "codex-config" : kind === "auth" ? "codex-auth" : "claude-config");
    if (path)
      (kind === "claude-config"
        ? selectedClaudeConfigs
        : kind === "config"
          ? selectedNativeConfigs
          : selectedNativeAuthFiles
      ).add(path);
    return path;
  });
  handle("workbench:groups", () => host.groups());
  handle("workbench:group-sidebar", () => host.groupSidebar());
  handle("workbench:update-group-sidebar", (value) => host.updateGroupSidebar(groupSidebarInput(value)));
  handle("workbench:native-session", (value) => {
    if (!isNativeSessionBridgeInput(value)) throw Object.assign(Error("原生会话协议请求无效。"), { statusCode: 400 });
    return host.nativeSession(value);
  });
  handle("workbench:group-snapshot", (value) => host.groupSnapshot(groupId(value)));
  handle("workbench:group-profile", (value) => host.groupProfile(groupId(value)));
  handle("workbench:update-group-profile", (value) => host.updateGroupProfile(groupProfileInput(value)));
  handle("workbench:group-search-paths", (value) => host.groupSearchPaths(groupPathSearchInput(value)));
  handle("workbench:group-path-targets", (value) => host.groupPathTargets(groupPathTargetsInput(value)));
  handle("workbench:steer-group-delivery", (value) => host.steerGroupDelivery(groupSteeringInput(value)));
  handle("workbench:withdraw-group-delivery", (value) => host.withdrawGroupDelivery(groupDeliveryInput(value)));
  const groupDirectories = async () => {
    const { preferences } = await host.workbenchPreferences();
    return new Set([...selectedDirectories, ...(preferences.defaultCwd ? [preferences.defaultCwd] : [])]);
  };
  handle("workbench:manage-group-member", async (value) =>
    host.manageGroupMember(manageGroupMemberInput(value, await groupDirectories(), groupRemoteSelections)),
  );
  handle("workbench:create-group", async (value) =>
    host.createGroup(createGroupInput(value, await groupDirectories(), groupRemoteSelections)),
  );
  handle("workbench:post-group-message", (value) => host.postGroupMessage(groupMessageInput(value)));
  handle("workbench:upload-group-image", (value) => host.uploadGroupImage(groupImageUpload(value)));
  handle("workbench:group-image-thumbnail", (value) => host.groupImageThumbnail(groupImageTarget(value)));
  handle("workbench:group-message-proof", (value) => host.groupMessageProof(groupMessageInput(value)));
  handle("workbench:set-group-paused", (value) => host.setGroupPaused(groupPauseInput(value)));
  handle("workbench:continue-group", (value) => host.continueGroup(groupContinueInput(value)));
  handle("workbench:configure-group-routing", (value) => host.configureGroupRouting(groupRoutingInput(value)));
  handle("workbench:add-remote-group-member", (value) =>
    host.addRemoteGroupMember(remoteGroupMemberInput(value, groupRemoteSelections)),
  );
  handle("workbench:reconcile-remote-group-member", (value) =>
    host.reconcileRemoteGroupMember(groupMemberInput(value)),
  );
  handle("workbench:engine-configurations", () => host.engineConfigurations());
  handle("workbench:preview-claude-import", async (value) => {
    const check = sources.capture();
    const preview = await host.previewClaudeImport(claudeImportInput(value, selectedClaudeConfigs));
    check();
    authorizedClaudePreviews.add(engineConfigurationId(preview.id));
    return preview;
  });
  handle("workbench:confirm-claude-import", (value) =>
    host.confirmClaudeImport(nativeImportPreviewId(value, authorizedClaudePreviews)),
  );
  handle("workbench:preview-codex-import", async (value) => {
    const check = sources.capture();
    const preview = await host.previewCodexImport(
      nativeImportInput(value, selectedNativeConfigs, selectedNativeAuthFiles),
    );
    check();
    authorizedImportPreviews.add(engineConfigurationId(preview.id));
    return preview;
  });
  handle("workbench:engine-import-receipt", (value) => host.engineImportReceipt(engineImportReceiptInput(value)));
  handle("workbench:confirm-codex-import", (value) =>
    host.confirmCodexImport(nativeImportPreviewId(value, authorizedImportPreviews)),
  );
  handle("workbench:preview-chatgpt-auth-import", async (value) => {
    const check = sources.capture();
    const input = chatgptAuthImportInput(value, selectedNativeAuthFiles),
      preview = await host.previewChatgptAuthImport(input);
    check();
    authorizedChatgptPreviews.set(engineConfigurationId(preview.id), input.id);
    return preview;
  });
  handle("workbench:confirm-chatgpt-auth-import", (value) =>
    host.confirmChatgptAuthImport(chatgptAuthConfirmationInput(value, authorizedChatgptPreviews)),
  );
  handle("workbench:create-engine-configuration", (value) =>
    host.createEngineConfiguration(engineConfigurationInput(value)),
  );
  handle("workbench:update-engine-configuration", (value) =>
    host.updateEngineConfiguration(engineConfigurationInput(value, true)),
  );
  handle("workbench:engine-diagnostics", (value) => host.engineDiagnostics(engineDiagnosticInput(value)));
  handle("workbench:delete-engine-configuration", (value) =>
    host.deleteEngineConfiguration(engineConfigurationTarget(value)),
  );
  handle("workbench:agent-engine-configuration", (value) => host.agentEngineConfiguration(executionId(value)));
  handle("workbench:select-agent-engine-configuration", (value) =>
    host.selectAgentEngineConfiguration(agentEngineConfigurationInput(value)),
  );
  handle("workbench:cron-manual-receipt", (value) => host.cronManualReceipt(cronRunInput(value)));
  handle("workbench:cron-run-details", (value) => host.cronRunDetails(cronRunDetailsInput(value)));
  handle("workbench:cron-snapshot", () => host.cronSnapshot());
  handle("workbench:create-cron-plan", (value) => {
    const input = cronPlanInput(value, false);
    if (!("conversationId" in input)) throw new Error("Invalid cron create request");
    return host.createCronPlan(input);
  });
  handle("workbench:edit-cron-plan", (value) => {
    const input = cronPlanInput(value, true);
    if (!("expectedRevision" in input)) throw new Error("Invalid cron edit request");
    return host.editCronPlan(input);
  });
  handle("workbench:enable-cron-plan", (value) => host.enableCronPlan(cronEnabledInput(value)));
  handle("workbench:run-cron-plan", (value) => host.runCronPlan(cronRunInput(value, true)));
  handle("workbench:stop-cron-bash", (value) => host.stopCronBash(cronPendingInput(value)));
  handle("workbench:cancel-cron-pending", (value) => host.cancelCronPending(cronPendingInput(value)));
  handle("workbench:delete-cron-plan", (value) => host.deleteCronPlan(executionId(value)));
  handle("workbench:knowledge-list", (value) => host.knowledgeList(knowledgeListInput(value)));
  handle("workbench:pin-knowledge-document", (value) => host.pinKnowledgeDocument(knowledgePinInput(value)));
  handle("workbench:knowledge-history", (value) => host.knowledgeHistory(knowledgeHistoryInput(value)));
  handle("workbench:knowledge-document", (value) => host.knowledgeDocument(knowledgeDocumentId(value)));
  handle("workbench:create-knowledge-document", (value) =>
    host.createKnowledgeDocument(knowledgeWriteInput(value, false)),
  );
  handle("workbench:save-knowledge-document", (value) => {
    const input = knowledgeWriteInput(value, true);
    return host.saveKnowledgeDocument({ ...input, expectedHash: input.expectedHash! });
  });
  handle("workbench:agent-documents", (value) => host.agentDocuments(executionId(value)));
  handle("workbench:undo-agent-memory", (value) => host.undoAgentMemory(agentMemoryUndoInput(value)));
  handle("workbench:save-agent-document", (value) => host.saveAgentDocument(agentDocumentInput(value)));
  handle("workbench:set-agent-paused", (value) => host.setAgentPaused(agentPauseInput(value)));
  handle("workbench:update-agent-profile", (value) => host.updateAgentProfile(agentProfileInput(value)));
  handle("workbench:set-agent-archived", (value) => host.setAgentArchived(agentArchiveInput(value)));
  handle("workbench:create-agent", (value) => host.createAgent(agentInput(value)));
  handle("workbench:workspace-events", (value) => host.workspaceEvents(workspaceInput("workspaceEvents", value)));
  handle("workbench:workspace-scope", (value) => host.workspaceScope(workspaceInput("workspaceScope", value)));
  handle("workbench:workspace-tree", (value) => host.workspaceTree(workspaceInput("workspaceTree", value)));
  handle("workbench:workspace-search-paths", (value) =>
    host.workspaceSearchPaths(workspaceInput("workspaceSearchPaths", value)),
  );
  handle("workbench:workspace-file", (value) => host.workspaceFile(workspaceInput("workspaceFile", value)));
  handle("workbench:workspace-git-status", (value) =>
    host.workspaceGitStatus(workspaceInput("workspaceGitStatus", value)),
  );
  handle("workbench:workspace-git-history", (value) =>
    host.workspaceGitHistory(workspaceInput("workspaceGitHistory", value)),
  );
  handle("workbench:workspace-git-commit", (value) =>
    host.workspaceGitCommit(workspaceInput("workspaceGitCommit", value)),
  );
  handle("workbench:workspace-git-diff", (value) => host.workspaceGitDiff(workspaceInput("workspaceGitDiff", value)));
  handle("workbench:projects", () => host.projects());
  handle("workbench:project", (value) => host.project(executionId(value)));
  handle("workbench:project-operation", (value) => host.projectOperation(executionId(value)));
  handle("workbench:create-project", (value) => host.createProject(createProjectInput(value, selectedDirectories)));
  handle("workbench:update-project", (value) => host.updateProject(updateProjectInput(value, selectedDirectories)));
  handle("workbench:create-conversation", (value) =>
    host.createConversation(conversationInput(value, selectedDirectories)),
  );
  handle("workbench:change-directory", (_value) => {
    throw Object.assign(Error(fixedConversationDirectoryMessage), { statusCode: 409 });
  });
  handle("workbench:upload-conversation-image", (value) =>
    host.uploadConversationImage(conversationImageUploadInput(value)),
  );
  handle("workbench:conversation-image", (value) => host.conversationImage(conversationImageHistoryInput(value)));
  handle("workbench:send-message", (value) => host.sendMessage(messageInput(value)));
  handle("workbench:steer-message", (value) => host.steerMessage(steeringInput(value)));
  handle("workbench:cancel-execution", (value) => host.cancelExecution(executionId(value)));
  handle("workbench:continue-configuration", (value) => host.continueConfigurationConflict(executionId(value)));
  handle("workbench:reconcile-execution", (value) => host.reconcileExecution(executionId(value)));
  handle("workbench:respond", (value) => host.respond(responseInput(value)));
  handle("workbench:quit", () => options.quit());
  handle("workbench:choose-directory", async () => {
    const path = await choose("cwd");
    if (path) selectedDirectories.add(path);
    return path;
  });
  return {
    actions: actions as ReadonlyMap<string, (value: unknown) => unknown>,
    close() {
      sources.invalidate();
      disposeInstalls.invalidate();
      authorizedImportPreviews.clear();
      authorizedChatgptPreviews.clear();
      authorizedClaudePreviews.clear();
      authorizedMcpPreviews.clear();
      groupRemoteSelections.clear();
      host.off("state", onState);
      disposeRemotes();
      disposeInstalls.close();
      actions.clear();
    },
  };
}
