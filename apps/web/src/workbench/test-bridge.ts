import { DevicesClient } from "./features/devices/client";
import { browserTestBridge } from "./browser-test-bridge";
import { remoteTestBridge } from "./remote-test-bridge";
import { vi } from "vitest";
import type { DesktopBridge, DesktopState, RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { RuntimeEventEnvelope, StoredExecution, KnowledgeList } from "@cwb/runtime-core";
export const emptySnapshot = (): RuntimeSnapshot => ({
  healthy: true,
  engines: [
    {
      id: "codex",
      available: true,
      capabilities: {
        changeDirectoryInSession: true,
        insertAtToolBoundary: false,
        releaseExecutionWhileWaiting: false,
      },
      readOnlyReconciliation: true,
      nativeSteering: true,
    },
    {
      id: "claude",
      available: true,
      capabilities: {
        changeDirectoryInSession: true,
        insertAtToolBoundary: false,
        releaseExecutionWhileWaiting: false,
      },
      readOnlyReconciliation: false,
      nativeSteering: false,
    },
  ],
  closing: false,
  agents: [],
  conversations: [],
  executions: [],
  pending: [],
  steering: [],
  sequence: 0,
});
export function makeBridge(snapshot = emptySnapshot()) {
  const events = new Set<(event: RuntimeEventEnvelope) => void>();
  const states = new Set<(state: DesktopState) => void>();
  const groups = vi.fn(
    async (..._args: Parameters<DesktopBridge["groups"]>): ReturnType<DesktopBridge["groups"]> => [],
  );
  const bridge = {
    primarySourceList: vi.fn(
      async (
        _input: Parameters<DesktopBridge["primarySourceList"]>[0],
      ): ReturnType<DesktopBridge["primarySourceList"]> => {
        throw Error("not configured");
      },
    ),
    selectPrimarySource: vi.fn(
      async (
        _input: Parameters<DesktopBridge["selectPrimarySource"]>[0],
      ): ReturnType<DesktopBridge["selectPrimarySource"]> => {
        throw Error("not configured");
      },
    ),
    localServerDetect: vi.fn<DesktopBridge["localServerDetect"]>(async () => ({
      platform: "linux",
      architecture: "x64",
      supported: true,
      programs: {},
      installations: [],
    })),
    localServerChoosePackage: vi.fn<DesktopBridge["localServerChoosePackage"]>(async () => undefined),
    localServerInstallPreview: vi.fn<DesktopBridge["localServerInstallPreview"]>(async () => {
      throw Error("Local manager fixture not configured");
    }),
    localServerInstall: vi.fn<DesktopBridge["localServerInstall"]>(async () => {
      throw Error("Local manager fixture not configured");
    }),
    localServerStatus: vi.fn<DesktopBridge["localServerStatus"]>(async () => {
      throw Error("Local manager fixture not configured");
    }),
    localServerCommand: vi.fn<DesktopBridge["localServerCommand"]>(async () => {
      throw Error("Local manager fixture not configured");
    }),
    localServerReceipt: vi.fn<DesktopBridge["localServerReceipt"]>(async () => null),
    localServerOperations: vi.fn<DesktopBridge["localServerOperations"]>(async () => ({ operations: [] })),
    localServerInspect: vi.fn<DesktopBridge["localServerInspect"]>(async () => {
      throw Error("Local manager fixture not configured");
    }),
    selectPrimaryServer: vi.fn<DesktopBridge["selectPrimaryServer"]>(async () => {}),
    localOwnedServerState: vi.fn<DesktopBridge["localOwnedServerState"]>(async () => ({
      revision: 0,
      desktop: { status: "stopped", ownership: "owned" },
    })),
    localOwnedServerCommand: vi.fn<DesktopBridge["localOwnedServerCommand"]>(async () => {
      throw Error("Local fixture not configured");
    }),
    localOwnedServerReceipt: vi.fn<DesktopBridge["localOwnedServerReceipt"]>(async () => null),
    ...remoteTestBridge(),
    ...browserTestBridge(),
    workspaceEvents: vi.fn(
      async (_input: Parameters<DesktopBridge["workspaceEvents"]>[0]): ReturnType<DesktopBridge["workspaceEvents"]> => {
        throw new Error("not configured");
      },
    ),
    workspaceScope: vi.fn(
      async (_input: Parameters<DesktopBridge["workspaceScope"]>[0]): ReturnType<DesktopBridge["workspaceScope"]> => {
        throw new Error("not configured");
      },
    ),
    workspaceSearchPaths: vi.fn(
      async (
        _input: Parameters<DesktopBridge["workspaceSearchPaths"]>[0],
      ): ReturnType<DesktopBridge["workspaceSearchPaths"]> => {
        throw new Error("not configured");
      },
    ),
    uploadConversationImage: vi.fn<DesktopBridge["uploadConversationImage"]>(async ({ id }) => ({ id })),
    conversationImage: vi.fn<DesktopBridge["conversationImage"]>(async () => {
      throw Error("image fixture unavailable");
    }),
    workspaceTree: vi.fn(
      async (_input: Parameters<DesktopBridge["workspaceTree"]>[0]): ReturnType<DesktopBridge["workspaceTree"]> => {
        throw new Error("not configured");
      },
    ),
    workspaceFile: vi.fn(
      async (_input: Parameters<DesktopBridge["workspaceFile"]>[0]): ReturnType<DesktopBridge["workspaceFile"]> => {
        throw new Error("not configured");
      },
    ),
    workspaceGitStatus: vi.fn(
      async (
        _input: Parameters<DesktopBridge["workspaceGitStatus"]>[0],
      ): ReturnType<DesktopBridge["workspaceGitStatus"]> => {
        throw new Error("not configured");
      },
    ),
    workspaceGitHistory: vi.fn(
      async (
        _input: Parameters<DesktopBridge["workspaceGitHistory"]>[0],
      ): ReturnType<DesktopBridge["workspaceGitHistory"]> => {
        throw new Error("not configured");
      },
    ),
    workspaceGitCommit: vi.fn(
      async (
        _input: Parameters<DesktopBridge["workspaceGitCommit"]>[0],
      ): ReturnType<DesktopBridge["workspaceGitCommit"]> => {
        throw new Error("not configured");
      },
    ),
    workspaceGitDiff: vi.fn(
      async (
        _input: Parameters<DesktopBridge["workspaceGitDiff"]>[0],
      ): ReturnType<DesktopBridge["workspaceGitDiff"]> => {
        throw new Error("not configured");
      },
    ),

    chooseSkillDirectory: vi.fn(async (): Promise<string | undefined> => undefined),
    skillResources: vi.fn(async (): ReturnType<DesktopBridge["skillResources"]> => []),
    openSkillFolder: vi.fn(async (_id: string) => {}),
    skillSource: vi.fn(async (_id: string): ReturnType<DesktopBridge["skillSource"]> => {
      throw new Error("not configured");
    }),
    createSkillResource: vi.fn(
      async (
        _input: Parameters<DesktopBridge["createSkillResource"]>[0],
      ): ReturnType<DesktopBridge["createSkillResource"]> => {
        throw new Error("not configured");
      },
    ),
    updateSkillResource: vi.fn(
      async (
        _input: Parameters<DesktopBridge["updateSkillResource"]>[0],
      ): ReturnType<DesktopBridge["updateSkillResource"]> => {
        throw new Error("not configured");
      },
    ),
    restoreDiscoveredSkill: vi.fn(async (_id: string) => {}),
    deleteSkillResource: vi.fn<DesktopBridge["deleteSkillResource"]>(async () => {}),
    chooseNativeMcpFile: vi.fn<DesktopBridge["chooseNativeMcpFile"]>(async () => undefined),
    previewNativeMcpImport: vi.fn<DesktopBridge["previewNativeMcpImport"]>(async () => {
      throw Error("Import fixture not configured");
    }),
    confirmNativeMcpImport: vi.fn<DesktopBridge["confirmNativeMcpImport"]>(async () => {
      throw Error("Import fixture not configured");
    }),
    nativeMcpImportRecords: vi.fn<DesktopBridge["nativeMcpImportRecords"]>(async () => []),
    nativeMcpImportReceipt: vi.fn<DesktopBridge["nativeMcpImportReceipt"]>(async (previewId) => ({
      state: "not_found",
      previewId,
    })),
    nativeResourceDiscovery: vi.fn(async (): ReturnType<DesktopBridge["nativeResourceDiscovery"]> => ({
      initialized: false,
      sources: [],
      items: [],
    })),
    mcpDetails: vi.fn<DesktopBridge["mcpDetails"]>(async () => {
      throw Error("Fixture not configured");
    }),
    testMcp: vi.fn<DesktopBridge["testMcp"]>(async () => {
      throw Error("Fixture not configured");
    }),
    mcpResources: vi.fn(async (): ReturnType<DesktopBridge["mcpResources"]> => []),
    createMcpResource: vi.fn(
      async (
        _input: Parameters<DesktopBridge["createMcpResource"]>[0],
      ): ReturnType<DesktopBridge["createMcpResource"]> => {
        throw new Error("not configured");
      },
    ),
    updateMcpResource: vi.fn(
      async (
        _input: Parameters<DesktopBridge["updateMcpResource"]>[0],
      ): ReturnType<DesktopBridge["updateMcpResource"]> => {
        throw new Error("not configured");
      },
    ),
    deleteMcpResource: vi.fn<DesktopBridge["deleteMcpResource"]>(async () => {}),
    agentResources: vi.fn(async (agentId: string): ReturnType<DesktopBridge["agentResources"]> => ({
      agentId,
      revision: 0,
      resourceIds: [],
    })),
    selectAgentResources: vi.fn(async (input: Parameters<DesktopBridge["selectAgentResources"]>[0]) => ({
      agentId: input.agentId,
      revision: input.expectedRevision + 1,
      resourceIds: input.resourceIds,
    })),
    chooseNativeEngineFile: vi.fn(
      async (_kind: "config" | "auth" | "claude-config"): Promise<string | undefined> => undefined,
    ),
    groups,
    groupSidebar: vi.fn<DesktopBridge["groupSidebar"]>(async () =>
      (await groups()).map((group) => ({
        group,
        preferences: { readThrough: 0, pinned: false, muted: false, archived: false },
        unread: 0,
        members: [],
        running: false,
        pending: false,
      })),
    ),
    updateGroupSidebar: vi.fn<DesktopBridge["updateGroupSidebar"]>(async () => ({ saved: true })),
    groupProfile: vi.fn<DesktopBridge["groupProfile"]>(async () => {
      throw Error("not mocked");
    }),
    updateGroupProfile: vi.fn<DesktopBridge["updateGroupProfile"]>(async () => {
      throw Error("not mocked");
    }),
    nativeSession: vi.fn<DesktopBridge["nativeSession"]>(async () => ({
      state: "unsupported",
      message: "原生会话暂不可用。",
    })),
    groupSnapshot: vi.fn(
      async (..._args: Parameters<DesktopBridge["groupSnapshot"]>): ReturnType<DesktopBridge["groupSnapshot"]> => {
        throw new Error("not configured");
      },
    ),
    groupSearchPaths: vi.fn<DesktopBridge["groupSearchPaths"]>(async () => {
      throw Error("not mocked");
    }),
    groupPathTargets: vi.fn<DesktopBridge["groupPathTargets"]>(async () => []),
    steerGroupDelivery: vi.fn<DesktopBridge["steerGroupDelivery"]>(async () => {
      throw Error("not mocked");
    }),
    withdrawGroupDelivery: vi.fn<DesktopBridge["withdrawGroupDelivery"]>(async () => {
      throw Error("not mocked");
    }),
    manageGroupMember: vi.fn<DesktopBridge["manageGroupMember"]>(async () => {
      throw Error("not mocked");
    }),
    createGroup: vi.fn(
      async (..._args: Parameters<DesktopBridge["createGroup"]>): ReturnType<DesktopBridge["createGroup"]> => {
        throw new Error("not configured");
      },
    ),
    postGroupMessage: vi.fn(
      async (
        ..._args: Parameters<DesktopBridge["postGroupMessage"]>
      ): ReturnType<DesktopBridge["postGroupMessage"]> => {
        throw new Error("not configured");
      },
    ),
    uploadGroupImage: vi.fn<DesktopBridge["uploadGroupImage"]>(async ({ imageId }) => ({ id: imageId })),
    groupImageThumbnail: vi.fn<DesktopBridge["groupImageThumbnail"]>(async () => ({ mimeType: "image/png", data: "" })),
    groupMessageProof: vi.fn<DesktopBridge["groupMessageProof"]>(async () => ({ accepted: false })),
    setGroupPaused: vi.fn(
      async (..._args: Parameters<DesktopBridge["setGroupPaused"]>): ReturnType<DesktopBridge["setGroupPaused"]> => {
        throw new Error("not configured");
      },
    ),
    continueGroup: vi.fn(
      async (..._args: Parameters<DesktopBridge["continueGroup"]>): ReturnType<DesktopBridge["continueGroup"]> => {
        throw new Error("not configured");
      },
    ),
    configureGroupRouting: vi.fn(
      async (
        ..._args: Parameters<DesktopBridge["configureGroupRouting"]>
      ): ReturnType<DesktopBridge["configureGroupRouting"]> => {
        throw new Error("not configured");
      },
    ),
    addRemoteGroupMember: vi.fn(
      async (
        ..._args: Parameters<DesktopBridge["addRemoteGroupMember"]>
      ): ReturnType<DesktopBridge["addRemoteGroupMember"]> => {
        throw new Error("not configured");
      },
    ),
    reconcileRemoteGroupMember: vi.fn(
      async (
        ..._args: Parameters<DesktopBridge["reconcileRemoteGroupMember"]>
      ): ReturnType<DesktopBridge["reconcileRemoteGroupMember"]> => {
        throw new Error("not configured");
      },
    ),
    engineImportReceipt: vi.fn<DesktopBridge["engineImportReceipt"]>(async (input) => ({
      ...input,
      state: "not_found",
    })),
    engineConfigurations: vi.fn(async (): ReturnType<DesktopBridge["engineConfigurations"]> => []),
    previewClaudeImport: vi.fn(
      async (
        _input: Parameters<DesktopBridge["previewClaudeImport"]>[0],
      ): ReturnType<DesktopBridge["previewClaudeImport"]> => {
        throw new Error("not configured");
      },
    ),
    confirmClaudeImport: vi.fn(async (_id: string): ReturnType<DesktopBridge["confirmClaudeImport"]> => {
      throw new Error("not configured");
    }),
    previewCodexImport: vi.fn(
      async (
        _input: Parameters<DesktopBridge["previewCodexImport"]>[0],
      ): ReturnType<DesktopBridge["previewCodexImport"]> => {
        throw new Error("not configured");
      },
    ),
    previewChatgptAuthImport: vi.fn(
      async (
        _input: Parameters<DesktopBridge["previewChatgptAuthImport"]>[0],
      ): ReturnType<DesktopBridge["previewChatgptAuthImport"]> => {
        throw new Error("not configured");
      },
    ),
    confirmChatgptAuthImport: vi.fn(
      async (
        _input: Parameters<DesktopBridge["confirmChatgptAuthImport"]>[0],
      ): ReturnType<DesktopBridge["confirmChatgptAuthImport"]> => {
        throw new Error("not configured");
      },
    ),
    confirmCodexImport: vi.fn(async (_id: string): ReturnType<DesktopBridge["confirmCodexImport"]> => {
      throw new Error("not configured");
    }),
    createEngineConfiguration: vi.fn(
      async (
        _input: Parameters<DesktopBridge["createEngineConfiguration"]>[0],
      ): ReturnType<DesktopBridge["createEngineConfiguration"]> => {
        throw new Error("not configured");
      },
    ),
    updateEngineConfiguration: vi.fn(
      async (
        _input: Parameters<DesktopBridge["updateEngineConfiguration"]>[0],
      ): ReturnType<DesktopBridge["updateEngineConfiguration"]> => {
        throw new Error("not configured");
      },
    ),
    deleteEngineConfiguration: vi.fn(async (_id: Parameters<DesktopBridge["deleteEngineConfiguration"]>[0]) => {}),
    agentEngineConfiguration: vi.fn(async (agentId: string) => ({ agentId, configurationId: null as string | null })),
    selectAgentEngineConfiguration: vi.fn(async (input: { agentId: string; configurationId: string | null }) => input),
    cronManualReceipt: vi.fn<DesktopBridge["cronManualReceipt"]>(async (input) => ({
      state: "not_found",
      planId: input.id,
      requestId: input.requestId,
    })),
    cronRunDetails: vi.fn<DesktopBridge["cronRunDetails"]>(async () => {
      throw Error("unused");
    }),
    cronSnapshot: vi.fn(async (): ReturnType<DesktopBridge["cronSnapshot"]> => ({
      timezone: "Asia/Shanghai",
      ready: true,
      plans: [],
      runs: [],
    })),
    createCronPlan: vi.fn(
      async (_input: Parameters<DesktopBridge["createCronPlan"]>[0]): ReturnType<DesktopBridge["createCronPlan"]> => {
        throw new Error("not configured");
      },
    ),
    editCronPlan: vi.fn<DesktopBridge["editCronPlan"]>(async () => {
      throw new Error("not configured");
    }),
    enableCronPlan: vi.fn<DesktopBridge["enableCronPlan"]>(async () => {
      throw new Error("not configured");
    }),
    runCronPlan: vi.fn(
      async (_input: Parameters<DesktopBridge["runCronPlan"]>[0]): ReturnType<DesktopBridge["runCronPlan"]> => {
        throw new Error("not configured");
      },
    ),
    stopCronBash: vi.fn<DesktopBridge["stopCronBash"]>(async () => {
      throw Error("unused");
    }),
    cancelCronPending: vi.fn(async () => {}),
    deleteCronPlan: vi.fn(async () => {}),
    state: vi.fn(async (): Promise<DesktopState> => ({ status: "ready", instanceId: "test-runtime" })),
    snapshot: vi.fn(async () => snapshot),
    setupAgent: vi.fn<DesktopBridge["setupAgent"]>(async (intent) => ({
      state: "accepted",
      intent,
      agent: { id: intent.agentId, engine: intent.engine, name: intent.name },
      configurationId: intent.configurationId,
    })),
    agentSetupReceipt: vi.fn<DesktopBridge["agentSetupReceipt"]>(async () => ({ state: "not_found" })),
    searchFirstConversationPaths: vi.fn<DesktopBridge["searchFirstConversationPaths"]>(async () => {
      throw Error("Unexpected first-message path search");
    }),
    startConversation: vi.fn<DesktopBridge["startConversation"]>(async () => {
      throw Error("not configured");
    }),
    conversationTraces: vi.fn<DesktopBridge["conversationTraces"]>(async (input) => ({
      conversationId: input.conversationId,
      ...(input.executionId ? { executionId: input.executionId } : {}),
      items: [],
      after: input.after ?? 0,
      sequence: input.through ?? input.after ?? 0,
      snapshotSequence: input.through ?? input.after ?? 0,
      hasMore: false,
      limited: false,
      availability: "unavailable",
    })),
    conversationExecutionPreferences: vi.fn<DesktopBridge["conversationExecutionPreferences"]>(async () => {
      throw Error("Execution preferences fixture not configured");
    }),
    saveConversationExecutionPreferences: vi.fn<DesktopBridge["saveConversationExecutionPreferences"]>(async () => {
      throw Error("Execution preferences fixture not configured");
    }),
    executionPreferencesReceipt: vi.fn<DesktopBridge["executionPreferencesReceipt"]>(async () => {
      throw Error("Execution preferences fixture not configured");
    }),
    conversationStartReceipt: vi.fn<DesktopBridge["conversationStartReceipt"]>(async () => ({ state: "not_found" })),
    moveConversationProject: vi.fn<DesktopBridge["moveConversationProject"]>(async () => {
      throw Error("Project move fixture not configured");
    }),
    renameConversation: vi.fn<DesktopBridge["renameConversation"]>(async (input) => ({
      id: input.conversationId,
      agentId: "a",
      cwd: "/workspace",
      title: input.title,
      titleRevision: input.expectedRevision + 1,
      titleSource: "manual",
    })),
    workbenchPreferences: vi.fn(async (): ReturnType<DesktopBridge["workbenchPreferences"]> => ({
      preferences: { revision: 0, defaultAgentId: null, defaultCwd: "/workspace", onboardingHandled: false },
      nativeDefaults: {
        codexConfig: "/home/test/.codex/config.toml",
        codexAuth: "/home/test/.codex/auth.json",
        claudeConfig: "/home/test/.claude/settings.json",
      },
    })),
    saveWorkbenchPreferences: vi.fn(async (input) => ({
      revision: input.expectedRevision + 1,
      defaultAgentId: input.defaultAgentId,
      defaultCwd: input.defaultCwd,
      onboardingHandled: input.onboardingHandled,
    })),
    projects: vi.fn(async () => snapshot.projects ?? []),
    project: vi.fn(async (id: string) => {
      const project = snapshot.projects?.find((x) => x.id === id);
      if (!project) throw Object.assign(Error("Project not found"), { statusCode: 404 });
      return project;
    }),
    projectOperation: vi.fn(async (_id: string): ReturnType<DesktopBridge["projectOperation"]> => {
      throw Error("not configured");
    }),
    createProject: vi.fn(
      async (_input: Parameters<DesktopBridge["createProject"]>[0]): ReturnType<DesktopBridge["createProject"]> => {
        throw Error("not configured");
      },
    ),
    updateProject: vi.fn(
      async (_input: Parameters<DesktopBridge["updateProject"]>[0]): ReturnType<DesktopBridge["updateProject"]> => {
        throw Error("not configured");
      },
    ),
    chooseDirectory: vi.fn(async (): Promise<string | undefined> => "/tmp/chosen"),
    knowledgeList: vi.fn(async (input?: Parameters<DesktopBridge["knowledgeList"]>[0]): Promise<KnowledgeList> => ({
      root: "/data/knowledge",
      query: input?.query ?? "",
      documents: [],
      diagnostics: [],
      total: 0,
      matched: 0,
      offset: input?.offset ?? 0,
      limit: input?.limit ?? 50,
      hasMore: false,
    })),
    knowledgeHistory: vi.fn<DesktopBridge["knowledgeHistory"]>(async () => ({})),
    pinKnowledgeDocument: vi.fn<DesktopBridge["pinKnowledgeDocument"]>(async ({ expectedRevision, ...pins }) => ({
      ...pins,
      revision: expectedRevision + 1,
    })),
    knowledgeDocument: vi.fn(async (id: string) => ({
      id,
      title: "文档",
      text: "# 文档",
      hash: "a".repeat(64),
      path: `/data/knowledge/${id}.md`,
    })),
    createKnowledgeDocument: vi.fn(async (input) => ({
      ...input,
      title: "文档",
      hash: "a".repeat(64),
      path: `/data/knowledge/${input.id}.md`,
    })),
    saveKnowledgeDocument: vi.fn(async (input) => ({
      ...input,
      title: "文档",
      hash: "b".repeat(64),
      path: `/data/knowledge/${input.id}.md`,
    })),
    agentDocuments: vi.fn<DesktopBridge["agentDocuments"]>(async (agentId: string) => ({
      agentId,
      prompt: { field: "prompt" as const, text: "", hash: "a".repeat(64) },
      memory: { field: "memory" as const, text: "", hash: "b".repeat(64) },
      paths: { prompt: `/data/agents/${agentId}/prompt.md`, memory: `/data/agents/${agentId}/memory.md` },
      writes: [],
    })),
    undoAgentMemory: vi.fn(async ({ id, key }) => ({ id, key, state: "applied" as const })),
    saveAgentDocument: vi.fn(async (input) => ({ field: input.field, text: input.text, hash: "c".repeat(64) })),
    setAgentPaused: vi.fn<DesktopBridge["setAgentPaused"]>(async ({ agentId, paused }) => ({
      id: agentId,
      engine: "codex",
      manuallyPaused: paused,
    })),
    updateAgentProfile: vi.fn<DesktopBridge["updateAgentProfile"]>(async ({ agentId, profile }) => ({
      id: agentId,
      engine: "codex",
      name: profile.name,
      avatar: profile.avatar ?? undefined,
      profileRevision: profile.expectedRevision + 1,
    })),
    setAgentArchived: vi.fn<DesktopBridge["setAgentArchived"]>(async ({ agentId, archived }) => ({
      id: agentId,
      engine: "codex",
      archived,
    })),
    createAgent: vi.fn(async (input) => input),
    createConversation: vi.fn(async (input) => ({
      ...input,
      cwd: input.cwd ?? snapshot.projects?.find((x) => x.id === input.projectId)?.cwd ?? "/tmp",
    })),
    changeDirectory: vi.fn(async (input) => ({ id: input.conversationId, agentId: "a", cwd: input.cwd })),
    sendMessage: vi.fn(async (input) => ({ ...input, agentId: "a", status: "queued", attempts: 0 }) as StoredExecution),
    steerMessage: vi.fn(async (input) => ({ ...input, nativeThreadId: "n", state: "accepted" as const })),
    cancelExecution: vi.fn(
      async (id: string) =>
        ({ id, conversationId: "c", agentId: "a", input: "", status: "cancelled", attempts: 1 }) as StoredExecution,
    ),
    continueConfigurationConflict: vi.fn<DesktopBridge["continueConfigurationConflict"]>(async () => {
      throw Error("Unconfigured test fixture");
    }),
    reconcileExecution: vi.fn(
      async (id: string) =>
        ({ id, conversationId: "c", agentId: "a", input: "", status: "unknown", attempts: 1 }) as StoredExecution,
    ),
    respond: vi.fn(async () => {}),
    requestQuit: vi.fn(async () => {}),
    markConversationRead: vi.fn<DesktopBridge["markConversationRead"]>(async () => {}),
    onRuntimeEvent: vi.fn((listener: (event: RuntimeEventEnvelope) => void) => {
      events.add(listener);
      return () => {
        events.delete(listener);
      };
    }),
    onState: vi.fn((listener: (state: DesktopState) => void) => {
      states.add(listener);
      return () => {
        states.delete(listener);
      };
    }),
    engineDiagnostics: vi.fn<DesktopBridge["engineDiagnostics"]>(async () => ({ programs: [], modelChecks: [] })),
  } satisfies DesktopBridge;
  return {
    bridge,
    events,
    states,
    emit: (event: RuntimeEventEnvelope) => {
      for (const listener of events) listener(event);
    },
  };
}
export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((ok) => {
    resolve = ok;
  });
  return { promise, resolve };
}
export const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** Explicit primary and connected-worker fixture; production has no default writable owner. */
export function makeDevicesClient(
  bridge: DesktopBridge,
  targets:
    import("@cwb/desktop-contracts").RemoteTarget | readonly import("@cwb/desktop-contracts").RemoteTarget[] = [],
  primaryInstanceId = "test-runtime",
) {
  const client = new DevicesClient(bridge);
  client.connectPrimary({ status: "ready", instanceId: primaryInstanceId });
  for (const target of Array.isArray(targets) ? targets : [targets])
    client.setState({
      hostId: target.hostId,
      phase: "connected",
      runtime: { role: "worker", instanceId: target.instanceId, phase: "ready", healthy: true, cron: "suspended" },
    });
  return client;
}
