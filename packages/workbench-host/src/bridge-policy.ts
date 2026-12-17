import { isAgentProfileUpdate } from "@cwb/runtime-core";
import {
  cronLocalTimePattern,
  validCronBashInput,
  type CronConversationPlanInput,
  type CronConversationPlanPatch,
} from "@cwb/runtime-core";
import { isKnowledgeHistoryRequest } from "@cwb/runtime-core";
import { conversationMessageFields, validConversationImages, validKnowledgeReferences } from "@cwb/runtime-core";
import {
  isKnowledgeDocumentId,
  knowledgePinFilterKeys,
  validKnowledgePinFilters,
  isKnowledgeFolder,
  isKnowledgePinUpdate,
  type KnowledgeListInput,
  isNewKnowledgeDocumentId,
  validEngineConfigurationEditScope,
  validEngineDiagnosticCommand,
} from "@cwb/runtime-core";
import type { EngineConfigurationInput, EngineConfigurationUpdate } from "@cwb/runtime-core";
import type { NativeResponse } from "@cwb/desktop-contracts";

/** Rejected before any host operation, unlike an unknown transport outcome. */
class DesktopValidationError extends Error {
  readonly statusCode = 400;
}

export const applicationUrl = "cwb://workbench/index.html";
export function trustedFrame(
  frame: { url: string; parent: unknown } | null,
  expectedWebContentsId: number,
  senderId: number,
): boolean {
  return (
    !!frame &&
    frame.parent === null &&
    frame.url.split("#", 1)[0] === applicationUrl &&
    senderId === expectedWebContentsId
  );
}
const identifier = (value: unknown): string => {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(value))
    throw new DesktopValidationError("Invalid identifier");
  return value;
};
function record(value: unknown, keys: string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new DesktopValidationError("Invalid desktop request");
  return value as Record<string, unknown>;
}
export function agentPauseInput(value: unknown) {
  const input = record(value, ["agentId", "paused"]);
  if (typeof input.paused !== "boolean") throw Object.assign(Error("Agent 暂停请求无效。"), { statusCode: 400 });
  return { agentId: executionId(input.agentId), paused: input.paused };
}

export function agentProfileInput(value: unknown) {
  const input = record(value, ["agentId", "profile"]);
  if (!isAgentProfileUpdate(input.profile)) throw new DesktopValidationError("Agent 资料请求无效。");
  return { agentId: executionId(input.agentId), profile: input.profile };
}

export function agentArchiveInput(value: unknown) {
  const input = record(value, ["agentId", "archived"]);
  if (typeof input.archived !== "boolean") throw Object.assign(Error("Agent 归档请求无效。"), { statusCode: 400 });
  return { agentId: executionId(input.agentId), archived: input.archived };
}

export function agentInput(value: unknown) {
  const input = record(value, ["id", "engine", "name"]);
  if (input.engine !== "codex" && input.engine !== "claude")
    throw new DesktopValidationError("Unsupported Agent engine");
  if (input.name !== undefined && (typeof input.name !== "string" || !input.name.trim() || input.name.length > 100))
    throw new DesktopValidationError("Invalid Agent name");
  return {
    id: identifier(input.id),
    engine: input.engine as "codex" | "claude",
    ...(typeof input.name === "string" ? { name: input.name } : {}),
  };
}
export function conversationInput(value: unknown, selectedDirectories: ReadonlySet<string>) {
  const input = record(value, ["id", "agentId", "cwd", "title", "projectId"]);
  const projectId = input.projectId === undefined ? undefined : identifier(input.projectId);
  if ((input.cwd !== undefined || !projectId) && (typeof input.cwd !== "string" || !selectedDirectories.has(input.cwd)))
    throw new DesktopValidationError("Choose the working directory with the native picker first");
  if (input.title !== undefined && (typeof input.title !== "string" || !input.title.trim() || input.title.length > 100))
    throw new DesktopValidationError("Invalid conversation title");
  return {
    id: identifier(input.id),
    agentId: identifier(input.agentId),
    ...(typeof input.cwd === "string" ? { cwd: input.cwd } : {}),
    ...(projectId ? { projectId } : {}),
    ...(typeof input.title === "string" ? { title: input.title } : {}),
  };
}
export function messageInput(value: unknown) {
  const input = record(value, conversationMessageFields);
  const images = input.images;
  const references = input.knowledgeReferences;
  if (references !== undefined && !validKnowledgeReferences(references))
    throw new DesktopValidationError("知识库引用无效。");
  if (images !== undefined && !validConversationImages(images)) throw new DesktopValidationError("图片引用无效。");
  if (
    typeof input.input !== "string" ||
    (!input.input.trim() && !images?.length && !references?.length) ||
    input.input.length > 1_000_000
  )
    throw new DesktopValidationError("Message is empty or exceeds the size limit");
  return {
    id: identifier(input.id),
    conversationId: identifier(input.conversationId),
    input: input.input,
    ...(images?.length ? { images } : {}),
    ...(references?.length ? { knowledgeReferences: references } : {}),
  };
}
export function steeringInput(value: unknown) {
  const input = record(value, ["id", "conversationId", "executionId", "attempt", "nativeTurnId", "input"]);
  const message = messageInput({ id: input.id, conversationId: input.conversationId, input: input.input });
  if (
    !Number.isInteger(input.attempt) ||
    (input.attempt as number) < 1 ||
    (input.attempt as number) > 4 ||
    typeof input.nativeTurnId !== "string" ||
    !input.nativeTurnId ||
    input.nativeTurnId.length > 200
  )
    throw new DesktopValidationError("Invalid native steering target");
  return {
    ...message,
    executionId: identifier(input.executionId),
    attempt: input.attempt as number,
    nativeTurnId: input.nativeTurnId,
  };
}
export function agentDocumentInput(
  value: unknown,
): Parameters<import("@cwb/desktop-contracts").DesktopBridge["saveAgentDocument"]>[0] {
  const input = record(value, ["agentId", "field", "expectedHash", "text"]);
  if (
    (input.field !== "prompt" && input.field !== "memory" && input.field !== "memory-settings") ||
    typeof input.expectedHash !== "string" ||
    !/^[a-f0-9]{64}$/.test(input.expectedHash) ||
    typeof input.text !== "string" ||
    input.text.length > 1_000_000
  )
    throw new DesktopValidationError("Invalid Agent document request");
  return {
    agentId: identifier(input.agentId),
    field: input.field,
    expectedHash: input.expectedHash,
    text: input.text,
  };
}
export function executionId(value: unknown): string {
  return identifier(value);
}
export function responseInput(value: unknown): NativeResponse {
  const input = record(value, ["executionId", "requestId", "decision", "answers", "attempt", "nativeTurnId"]);
  if (
    !Number.isInteger(input.attempt) ||
    (input.attempt as number) < 1 ||
    (input.attempt as number) > 4 ||
    typeof input.nativeTurnId !== "string" ||
    !input.nativeTurnId ||
    input.nativeTurnId.length > 200
  )
    throw new DesktopValidationError("Invalid native request target");
  const target = { attempt: input.attempt as number, nativeTurnId: input.nativeTurnId };
  if (
    !(typeof input.requestId === "string" && input.requestId.length <= 200) &&
    !(typeof input.requestId === "number" && Number.isSafeInteger(input.requestId))
  )
    throw new DesktopValidationError("Invalid native request ID");
  if (input.decision !== undefined && input.answers !== undefined)
    throw new DesktopValidationError("Supply one response type");
  const executionId = identifier(input.executionId);
  if (typeof input.decision === "string" && ["accept", "decline", "cancel"].includes(input.decision))
    return {
      ...target,
      executionId,
      requestId: input.requestId as string | number,
      decision: input.decision as NativeResponse["decision"],
    };
  if (!input.answers || typeof input.answers !== "object" || Array.isArray(input.answers))
    throw new DesktopValidationError("Invalid response");
  const answers = input.answers as Record<string, unknown>;
  if (
    Object.keys(answers).length > 100 ||
    Object.values(answers).some(
      (value) =>
        !Array.isArray(value) ||
        value.length > 100 ||
        value.some((answer) => typeof answer !== "string" || answer.length > 10_000),
    )
  )
    throw new DesktopValidationError("Invalid answers");
  return {
    ...target,
    executionId,
    requestId: input.requestId as string | number,
    answers: answers as Record<string, string[]>,
  };
}

export function knowledgeDocumentId(value: unknown): string {
  if (!isKnowledgeDocumentId(value)) throw new DesktopValidationError("Invalid knowledge document ID");
  return value;
}
export function knowledgeListInput(value: unknown) {
  const input = record(value ?? {}, [
    "query",
    "offset",
    "limit",
    "folder",
    "conversationId",
    "scope",
    "scopeId",
    ...knowledgePinFilterKeys,
  ]);
  if (!validKnowledgePinFilters(input)) throw new DesktopValidationError("Invalid knowledge pin filters");
  if (
    knowledgePinFilterKeys.some((key) => input[key] !== undefined) &&
    ["folder", "scope", "scopeId", "conversationId"].some((key) => input[key] !== undefined)
  )
    throw new DesktopValidationError("Conflicting knowledge filters");
  if (input.conversationId !== undefined) {
    identifier(input.conversationId);
    if (input.folder !== undefined) throw new DesktopValidationError("Knowledge conversation and folder conflict");
  }
  if (input.scope !== undefined || input.scopeId !== undefined) {
    if (input.folder !== undefined || input.conversationId !== undefined)
      throw new DesktopValidationError("Conflicting knowledge scope");
    if (input.scope === "agent" || input.scope === "project") identifier(input.scopeId);
    else if (input.scope !== "global" || input.scopeId !== undefined)
      throw new DesktopValidationError("Invalid knowledge scope");
  }
  if (input.folder !== undefined && !isKnowledgeFolder(input.folder))
    throw new DesktopValidationError("Invalid knowledge folder");
  if (input.query !== undefined && (typeof input.query !== "string" || input.query.length > 200))
    throw new DesktopValidationError("Invalid knowledge query");
  if (input.offset !== undefined && (!Number.isInteger(input.offset) || (input.offset as number) < 0))
    throw new DesktopValidationError("Invalid knowledge offset");
  if (
    input.limit !== undefined &&
    (!Number.isInteger(input.limit) || (input.limit as number) < 1 || (input.limit as number) > 100)
  )
    throw new DesktopValidationError("Invalid knowledge limit");
  return input as KnowledgeListInput;
}
export function knowledgePinInput(value: unknown) {
  if (!isKnowledgePinUpdate(value)) throw new DesktopValidationError("Invalid knowledge pins");
  return value;
}
export function knowledgeWriteInput(value: unknown, editing: boolean) {
  const input = record(value, editing ? ["id", "text", "expectedHash"] : ["id", "text"]);
  if (typeof input.text !== "string" || input.text.length > 1_000_000)
    throw new DesktopValidationError("Invalid knowledge text");
  if (editing && (typeof input.expectedHash !== "string" || !/^[a-f0-9]{64}$/.test(input.expectedHash)))
    throw new DesktopValidationError("Invalid knowledge hash");
  if (!editing && !isNewKnowledgeDocumentId(input.id))
    throw new DesktopValidationError("Invalid new knowledge document ID");
  return {
    id: knowledgeDocumentId(input.id),
    text: input.text,
    ...(editing ? { expectedHash: input.expectedHash as string } : {}),
  };
}

export function cronPlanInput(value: unknown, editing: false): CronConversationPlanInput;
export function cronPlanInput(value: unknown, editing: true): CronConversationPlanPatch;
export function cronPlanInput(value: unknown, editing: boolean) {
  const input = record(
    value,
    editing
      ? ["id", "expectedRevision", "name", "expression", "localAt", "input", "bash"]
      : ["id", "name", "expression", "localAt", "conversationId", "input", "bash"],
  );
  if (
    typeof input.name !== "string" ||
    !input.name.trim() ||
    input.name.length > 200 ||
    !(input.bash === undefined
      ? typeof input.input === "string" && input.input.trim() && input.input.length <= 1_000_000
      : input.input === undefined && validCronBashInput(input.bash))
  )
    throw new DesktopValidationError("Invalid cron plan");
  if (editing && (!Number.isSafeInteger(input.expectedRevision) || (input.expectedRevision as number) < 1))
    throw new DesktopValidationError("Invalid cron revision");
  const schedule =
    typeof input.localAt === "string" &&
    input.expression === undefined &&
    new RegExp(cronLocalTimePattern).test(input.localAt)
      ? { localAt: input.localAt }
      : typeof input.expression === "string" &&
          input.localAt === undefined &&
          input.expression.trim() &&
          input.expression.length <= 200
        ? { expression: input.expression }
        : undefined;
  if (!schedule) throw new DesktopValidationError("Invalid cron schedule");
  return {
    id: identifier(input.id),
    name: input.name,
    ...schedule,
    ...(input.bash === undefined ? { input: input.input } : { bash: input.bash }),
    ...(editing
      ? { expectedRevision: input.expectedRevision as number }
      : { conversationId: identifier(input.conversationId) }),
  };
}
export function cronEnabledInput(value: unknown) {
  const input = record(value, ["id", "enabled"]);
  if (typeof input.enabled !== "boolean") throw new DesktopValidationError("Invalid cron enabled state");
  return { id: identifier(input.id), enabled: input.enabled };
}
export function cronRunInput(value: unknown, mutation = false) {
  const input = record(value, ["id", "requestId", ...(mutation ? ["expectedRevision"] : [])]);
  const revision = input.expectedRevision;
  if (revision !== undefined && (!Number.isSafeInteger(revision) || Number(revision) < 1))
    throw new DesktopValidationError("Invalid cron revision");
  return {
    id: identifier(input.id),
    requestId: identifier(input.requestId),
    ...(revision === undefined ? {} : { expectedRevision: revision as number }),
  };
}

export function cronRunDetailsInput(value: unknown) {
  const input = record(value, ["runId"]);
  return { runId: identifier(input.runId) };
}
export function cronPendingInput(value: unknown) {
  const input = record(value, ["id", "runId"]);
  return { id: identifier(input.id), runId: identifier(input.runId) };
}

export const desktopRuntimeDirectory = "runtime-owned-v1";
export function engineConfigurationId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value))
    throw new DesktopValidationError("Invalid configuration identifier");
  return value;
}
export function engineFileKind(value: unknown): "config" | "auth" | "claude-config" {
  if (value !== "config" && value !== "auth" && value !== "claude-config")
    throw new DesktopValidationError("Invalid native configuration file kind");
  return value;
}
export function nativeImportInput(value: unknown, configFiles: ReadonlySet<string>, authFiles: ReadonlySet<string>) {
  const input = record(value, ["configPath", "authPath"]);
  if (
    typeof input.configPath !== "string" ||
    !configFiles.has(input.configPath) ||
    (input.authPath !== undefined && (typeof input.authPath !== "string" || !authFiles.has(input.authPath)))
  )
    throw new DesktopValidationError("Choose native configuration files with the picker first");
  return { configPath: input.configPath, ...(typeof input.authPath === "string" ? { authPath: input.authPath } : {}) };
}
export function claudeImportInput(value: unknown, files: ReadonlySet<string>) {
  const input = record(value, ["configPath"]);
  return nativeImportInput(input, files, new Set());
}
export function engineConfigurationTarget(value: unknown): { id: string; engine: "codex" | "claude" } {
  if (typeof value === "string") return { id: engineConfigurationId(value), engine: "codex" as const };
  const input = record(value, ["id", "engine"]);
  if (input.engine !== "codex" && input.engine !== "claude")
    throw new DesktopValidationError("Invalid configuration engine");
  return { id: engineConfigurationId(input.id), engine: input.engine };
}
export function engineConfigurationInput(value: unknown): EngineConfigurationInput;
export function engineConfigurationInput(value: unknown, editing: true): EngineConfigurationUpdate;
export function engineConfigurationInput(
  value: unknown,
  editing = false,
): EngineConfigurationInput | EngineConfigurationUpdate {
  const input = record(value, [
    "id",
    "engine",
    "name",
    "model",
    "baseUrl",
    "reasoningEffort",
    "authentication",
    ...(editing ? ["expectedRevision", "scope"] : []),
  ]);
  const id = engineConfigurationId(input.id);
  if (input.engine !== undefined && input.engine !== "codex" && input.engine !== "claude")
    throw new DesktopValidationError("Invalid configuration engine");
  if (
    input.engine === "claude" &&
    (Object.hasOwn(input, "reasoningEffort") ||
      (input.authentication &&
        typeof input.authentication === "object" &&
        !["api-key", "bearer"].includes((input.authentication as Record<string, unknown>).kind as string)))
  )
    throw new DesktopValidationError("Claude 支持 API Key 或静态 Bearer，不支持 Codex 推理档位或无认证。");
  if (
    typeof input.name !== "string" ||
    !input.name.trim() ||
    input.name.length > 200 ||
    typeof input.model !== "string" ||
    !(
      input.engine === "claude"
        ? /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}(?:\[1m\])?$/
        : /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/
    ).test(input.model)
  )
    throw new DesktopValidationError("配置名称或模型格式无效。");
  if (input.engine === "claude" && !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}(?:\[1m\])?$/.test(input.model))
    throw new DesktopValidationError("Claude 模型格式无效。");
  if (
    (!editing && typeof input.baseUrl !== "string") ||
    (input.baseUrl !== undefined &&
      (typeof input.baseUrl !== "string" || input.baseUrl.length > 2000 || !input.baseUrl))
  )
    throw new DesktopValidationError("服务地址格式无效。");
  if (input.baseUrl !== undefined) {
    try {
      const url = new URL(input.baseUrl as string);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
        throw new Error();
    } catch {
      throw new DesktopValidationError("服务地址不能包含认证、查询或片段信息。");
    }
  }
  if (
    input.reasoningEffort !== undefined &&
    !["none", "minimal", "low", "medium", "high", "xhigh"].includes(input.reasoningEffort as string)
  )
    throw new DesktopValidationError("推理档位格式无效。");
  let authentication: EngineConfigurationInput["authentication"] | undefined;
  if (input.authentication !== undefined) {
    const auth = record(input.authentication, ["kind", "key"]);
    if (auth.kind === "none" && auth.key === undefined) authentication = { kind: "none" };
    else if (
      (auth.kind === "api-key" || (auth.kind === "bearer" && input.engine === "claude")) &&
      typeof auth.key === "string" &&
      auth.key.trim() &&
      auth.key.length <= 16384 &&
      !/[\r\n\0]/.test(auth.key)
    )
      authentication = { kind: auth.kind as "api-key" | "bearer", key: auth.key };
    else throw new DesktopValidationError("认证密钥格式无效。");
  } else if (!editing) throw new DesktopValidationError("请明确选择认证方式。");
  const fields = {
    id,
    ...(input.engine !== undefined ? { engine: input.engine as "codex" | "claude" } : {}),
    name: input.name,
    model: input.model,
    ...(typeof input.baseUrl === "string" ? { baseUrl: input.baseUrl } : {}),
    ...(typeof input.reasoningEffort === "string" ? { reasoningEffort: input.reasoningEffort } : {}),
    ...(authentication ? { authentication } : {}),
  };
  if (editing) {
    if (!Number.isSafeInteger(input.expectedRevision) || (input.expectedRevision as number) < 1)
      throw new DesktopValidationError("配置版本无效。");
    const scope = input.scope;
    if (scope !== undefined && !validEngineConfigurationEditScope(scope))
      throw new DesktopValidationError("配置修改范围无效。");
    return { ...fields, expectedRevision: input.expectedRevision as number, ...(scope ? { scope } : {}) };
  }
  return { ...fields, baseUrl: input.baseUrl as string, authentication: authentication! };
}
export function agentEngineConfigurationInput(value: unknown) {
  const input = record(value, ["agentId", "configurationId"]);
  return {
    agentId: identifier(input.agentId),
    configurationId: input.configurationId === null ? null : engineConfigurationId(input.configurationId),
  };
}
export function engineDiagnosticInput(value: unknown) {
  const input = record(value, ["target", "command"]);
  const target = input.target === undefined ? undefined : record(input.target, ["hostId", "instanceId"]);
  if (input.command !== undefined && !validEngineDiagnosticCommand(input.command))
    throw new DesktopValidationError("诊断参数无效。");
  return {
    ...(target
      ? {
          target: {
            hostId: engineConfigurationId(target.hostId),
            instanceId: engineConfigurationId(target.instanceId),
          },
        }
      : {}),
    ...(input.command ? { command: input.command } : {}),
  };
}
export function nativeImportPreviewId(value: unknown, authorized: ReadonlySet<string>): string {
  const id = engineConfigurationId(value);
  if (!authorized.has(id)) throw new DesktopValidationError("请先预览已选择的原生配置文件。");
  return id;
}

export function chatgptAuthImportInput(value: unknown, authFiles: ReadonlySet<string>) {
  const input = record(value, ["id", "expectedRevision", "authPath"]);
  if (typeof input.authPath !== "string" || !authFiles.has(input.authPath))
    throw new DesktopValidationError("请先使用原生文件选择器选择auth.json。");
  if (!Number.isSafeInteger(input.expectedRevision) || (input.expectedRevision as number) < 1)
    throw new DesktopValidationError("配置版本无效。");
  return {
    id: engineConfigurationId(input.id),
    expectedRevision: input.expectedRevision as number,
    authPath: input.authPath,
  };
}
export function chatgptAuthConfirmationInput(value: unknown, authorized: ReadonlyMap<string, string>) {
  const input = record(value, ["id", "previewId"]),
    id = engineConfigurationId(input.id),
    previewId = engineConfigurationId(input.previewId);
  if (authorized.get(previewId) !== id) throw new DesktopValidationError("请先预览此配置所选择的登录文件。");
  return { id, previewId };
}

export function engineImportReceiptInput(value: unknown) {
  const input = record(value, ["engine", "previewId", "configurationId"]);
  if (
    !["codex", "claude"].includes(input.engine as string) ||
    (input.configurationId !== undefined && input.engine !== "codex")
  )
    throw new DesktopValidationError("Invalid import receipt target");
  return {
    engine: input.engine as "codex" | "claude",
    previewId: engineConfigurationId(input.previewId),
    ...(input.configurationId === undefined ? {} : { configurationId: engineConfigurationId(input.configurationId) }),
  };
}

export function knowledgeHistoryInput(input: unknown) {
  if (!isKnowledgeHistoryRequest(input)) throw Object.assign(Error("知识库历史操作无效。"), { statusCode: 400 });
  return input;
}
