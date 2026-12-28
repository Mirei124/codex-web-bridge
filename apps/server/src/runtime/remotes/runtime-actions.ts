import {
  conversationMessageFields,
  sameConversationImages,
  validFirstConversationPathReferences,
  validConversationImages,
  validFirstConversationImages,
  validKnowledgeReferences,
} from "@cwb/runtime-core";
import { isConversationProjectInput } from "@cwb/runtime-core";
import {
  fixedConversationDirectoryMessage,
  validExecutionPreferences,
  validConversationExecutionPreferences,
  validSaveExecutionPreferences,
  isExecutionPreferencesReceipt,
} from "@cwb/runtime-core";
import { cronActions, cronNativeAction } from "./cron-actions.js";
import { engineNativeAction } from "./engine-actions.js";
import { libraryActions, libraryAction } from "./library-actions.js";
import { projectMutationReply } from "./project-replies.js";
import { isAbsolute } from "node:path";
import { createHash } from "node:crypto";
import type { RemoteAction, RemoteResultRef } from "@cwb/runtime-core";
import { RemoteError, record, uuid } from "./types.js";
const id = (value: unknown): value is string => typeof value === "string" && /^[-_A-Za-z0-9]{1,100}$/.test(value);
function object(value: unknown, keys: string[]) {
  if (!record(value) || Object.keys(value).some((key) => !keys.includes(key)))
    throw new RemoteError("远端请求包含不支持的字段。", 400);
  return value;
}
function needId(value: unknown): string {
  if (!id(value)) throw new RemoteError("远端目标 ID 无效。", 400);
  return value;
}
export function requestHash(value: unknown): string {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canonical)
      : record(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, canonical(value[key])]),
          )
        : value;
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}
export interface NativeAction {
  path: string;
  method?: "DELETE";
  body: Record<string, unknown> | undefined;
  target: string;
}
/** No incoming URL/method can influence this exhaustive native endpoint mapping. */
export function nativeAction(
  action: RemoteAction,
  input: unknown,
  parameter?: string,
  selectedPath?: (selectionId: string, purpose?: "cwd" | "skill") => string,
): NativeAction {
  if (
    [
      "updateEngineConfiguration",
      "removeEngineConfiguration",
      "confirmEngineImport",
      "confirmEngineAuthImport",
    ].includes(action)
  )
    return engineNativeAction(action, input, parameter);
  if (cronActions.has(action)) return cronNativeAction(action, input, parameter);
  if (libraryActions.has(action)) return libraryAction(action, input, parameter, selectedPath);
  switch (action) {
    case "createGroupBinding": {
      const outer = object(input, ["binding"]),
        value = object(outer.binding, [
          "id",
          "coordinatorId",
          "groupId",
          "memberId",
          "agentId",
          "conversationId",
          "selectionId",
        ]);
      for (const key of ["id", "coordinatorId", "groupId", "memberId", "agentId", "conversationId"]) needId(value[key]);
      if (!uuid(value.selectionId)) throw new RemoteError("请先选择远端目录。", 400);
      const { selectionId, ...rest } = value;
      return {
        path: "/group-workers/bindings",
        body: { ...rest, cwd: selectedPath?.(selectionId) },
        target: needId(value.id),
      };
    }
    case "deliverGroup": {
      const outer = object(input, ["delivery"]),
        value = object(outer.delivery, [
          "id",
          "dataId",
          "coordinatorId",
          "groupId",
          "memberId",
          "executionId",
          "input",
          "toolContext",
        ]);
      for (const key of ["id", "dataId", "coordinatorId", "groupId", "memberId", "executionId"]) needId(value[key]);
      if (typeof value.input !== "string" || !value.input.trim() || Buffer.byteLength(value.input, "utf8") > 1_000_000)
        throw new RemoteError("群投递正文无效。", 400);
      return {
        path: `/group-workers/bindings/${encodeURIComponent(needId(parameter))}/deliveries`,
        body: value,
        target: needId(value.id),
      };
    }
    case "createProject": {
      const outer = object(input, ["project"]),
        value = object(outer.project, ["id", "name", "group", "selectionId", "defaultAgentId"]);
      if (!uuid(value.selectionId)) throw new RemoteError("请先选择远端项目目录。", 400);
      const { selectionId, ...rest } = value;
      return { path: "/projects", body: { ...rest, cwd: selectedPath?.(selectionId) }, target: needId(value.id) };
    }
    case "updateProject": {
      const outer = object(input, ["patch"]),
        value = object(outer.patch, ["expectedRevision", "name", "group", "archived", "selectionId", "defaultAgentId"]);
      if (!Number.isSafeInteger(value.expectedRevision) || (value.expectedRevision as number) < 1)
        throw new RemoteError("项目版本无效。", 400);
      if (value.selectionId !== undefined && !uuid(value.selectionId))
        throw new RemoteError("请先选择远端项目目录。", 400);
      const { selectionId, ...rest } = value;
      return {
        path: `/projects/${encodeURIComponent(needId(parameter))}`,
        body: { ...rest, ...(selectionId === undefined ? {} : { cwd: selectedPath?.(selectionId) }) },
        target: parameter!,
      };
    }
    case "createAgent": {
      const outer = object(input, ["agent"]),
        value = object(outer.agent, ["id", "engine", "name"]);
      return { path: "/agents", body: value, target: needId(value.id) };
    }
    case "createEngineConfiguration": {
      const outer = object(input, ["configuration"]);
      if (
        !record(outer.configuration) ||
        !uuid(outer.configuration.id) ||
        !["codex", "claude"].includes(outer.configuration.engine as string)
      )
        throw new RemoteError("请明确选择引擎与配置 ID。", 400);
      const { engine, ...configuration } = outer.configuration;
      return { path: `/engine-configurations/${engine}`, body: configuration, target: configuration.id as string };
    }
    case "bindEngineConfiguration": {
      const value = object(input, ["configurationId"]);
      return {
        path: `/agents/${encodeURIComponent(needId(parameter))}/engine-configuration`,
        body: value,
        target: parameter!,
      };
    }
    case "saveExecutionPreferences": {
      if (!validSaveExecutionPreferences(input)) throw new RemoteError("会话设置必须为完整有效组合。", 400);
      return { path: "/conversation-execution-preferences", body: { ...input }, target: input.id };
    }
    case "startConversation": {
      const value = object(input, [
        "id",
        "conversationId",
        "executionId",
        "agentId",
        "projectId",
        "selectionId",
        "preferencesRevision",
        "input",
        "images",
        "initialExecutionPreferences",
        "pathReferences",
      ]);
      for (const key of ["id", "conversationId", "executionId"]) needId(value[key]);
      if (
        (value.initialExecutionPreferences !== undefined &&
          !validExecutionPreferences(value.initialExecutionPreferences)) ||
        (value.agentId !== undefined && !id(value.agentId)) ||
        (value.projectId !== undefined && !id(value.projectId)) ||
        (value.selectionId !== undefined && !uuid(value.selectionId)) ||
        (value.preferencesRevision !== undefined &&
          (!Number.isSafeInteger(value.preferencesRevision) || (value.preferencesRevision as number) < 0)) ||
        typeof value.input !== "string" ||
        (value.images !== undefined && !validFirstConversationImages(value.images)) ||
        (value.pathReferences !== undefined &&
          (!value.selectionId || !validFirstConversationPathReferences(value.pathReferences))) ||
        (!value.input.trim() && !(value.images as unknown[] | undefined)?.length) ||
        value.input.length > 1_000_000
      )
        throw new RemoteError("首消息参数无效。", 400);
      const { selectionId, ...rest } = value;
      return {
        path: "/conversation-starts",
        body: { ...rest, ...(selectionId === undefined ? {} : { cwd: selectedPath?.(selectionId as string) }) },
        target: needId(value.id),
      };
    }
    case "moveConversationProject": {
      const value = object(input, ["expectedRevision", "projectId"]);
      const conversationId = needId(parameter);
      if (!isConversationProjectInput({ ...value, conversationId })) throw new RemoteError("会话项目参数无效。", 400);
      return {
        path: `/conversations/${encodeURIComponent(conversationId)}/project`,
        body: value,
        target: conversationId,
      };
    }
    case "renameConversation": {
      const value = object(input, ["expectedRevision", "title"]);
      if (
        !Number.isSafeInteger(value.expectedRevision) ||
        (value.expectedRevision as number) < 0 ||
        typeof value.title !== "string" ||
        !value.title.trim() ||
        value.title.length > 120
      )
        throw new RemoteError("会话标题参数无效。", 400);
      return { path: `/conversations/${encodeURIComponent(needId(parameter))}/title`, body: value, target: parameter! };
    }
    case "saveWorkbenchPreferences": {
      const value = object(input, ["expectedRevision", "defaultAgentId", "selectionId", "onboardingHandled"]);
      if (
        !Number.isSafeInteger(value.expectedRevision) ||
        (value.expectedRevision as number) < 0 ||
        (value.defaultAgentId !== null && !id(value.defaultAgentId)) ||
        !uuid(value.selectionId) ||
        typeof value.onboardingHandled !== "boolean"
      )
        throw new RemoteError("默认设置参数无效。", 400);
      const { selectionId, ...rest } = value;
      return {
        path: "/workbench-preferences",
        body: { ...rest, defaultCwd: selectedPath?.(selectionId as string) },
        target: "preferences",
      };
    }
    case "createConversation": {
      const outer = object(input, ["conversation"]),
        value = object(outer.conversation, ["id", "agentId", "projectId", "title", "selectionId"]);
      if (
        (value.selectionId !== undefined && !uuid(value.selectionId)) ||
        (value.selectionId === undefined && !id(value.projectId)) ||
        (value.projectId !== undefined && !id(value.projectId))
      )
        throw new RemoteError("请先选择项目或此设备目录。", 400);
      const { selectionId, ...rest } = value;
      return {
        path: "/conversations",
        body: {
          ...rest,
          ...(selectionId === undefined ? {} : { cwd: selectedPath ? selectedPath(selectionId as string) : undefined }),
        },
        target: needId(value.id),
      };
    }
    case "changeDirectory":
      throw new RemoteError(fixedConversationDirectoryMessage, 409);
    case "sendMessage": {
      const outer = object(input, ["execution"]),
        value = object(outer.execution, conversationMessageFields);
      return { path: "/executions", body: value, target: needId(value.id) };
    }
    case "cancelExecution":
    case "continueConfiguration":
    case "reconcileExecution": {
      object(input, []);
      return {
        path: `/executions/${encodeURIComponent(needId(parameter))}/${action === "cancelExecution" ? "cancel" : action === "continueConfiguration" ? "continue-configuration" : "reconcile"}`,
        body: undefined,
        target: parameter!,
      };
    }
    case "steerMessage": {
      const outer = object(input, ["steering"]),
        value = object(outer.steering, ["id", "conversationId", "executionId", "attempt", "nativeTurnId", "input"]);
      return { path: "/steering", body: value, target: needId(value.id) };
    }
    case "respond": {
      const outer = object(input, ["response"]),
        value = object(outer.response, ["executionId", "requestId", "attempt", "nativeTurnId", "decision", "answers"]);
      return { path: "/requests/respond", body: value, target: needId(value.executionId) };
    }
    default:
      throw new RemoteError("不支持的远端动作。", 400);
  }
}
export function validNativeResult(action: RemoteAction, target: string, value: unknown): boolean {
  if (!record(value)) return false;
  if (action === "saveExecutionPreferences") return isExecutionPreferencesReceipt(value) && value.intent.id === target;
  if (action === "startConversation") return conversationStartReply(value, target);
  if (action === "saveWorkbenchPreferences") return preferencesReply(value);
  if (action === "moveConversationProject")
    return (
      value.id === target &&
      id(value.agentId) &&
      Number.isSafeInteger(value.projectRevision) &&
      (value.projectId === undefined || id(value.projectId))
    );
  if (action === "renameConversation")
    return (
      value.id === target &&
      id(value.agentId) &&
      typeof value.title === "string" &&
      Number.isSafeInteger(value.titleRevision)
    );
  if (action === "createGroupBinding")
    return (
      value.id === target &&
      uuid(value.dataId) &&
      id(value.coordinatorId) &&
      id(value.groupId) &&
      id(value.memberId) &&
      id(value.agentId) &&
      id(value.conversationId) &&
      typeof value.cwd === "string" &&
      value.cwd.length <= 4096 &&
      isAbsolute(value.cwd)
    );
  if (action === "deliverGroup") {
    const execution = value.execution;
    return (
      value.id === target &&
      uuid(value.dataId) &&
      id(value.bindingId) &&
      id(value.coordinatorId) &&
      id(value.groupId) &&
      id(value.memberId) &&
      id(value.agentId) &&
      id(value.conversationId) &&
      id(value.executionId) &&
      typeof value.inputHash === "string" &&
      /^[a-f0-9]{64}$/.test(value.inputHash) &&
      (value.contextHash === undefined ||
        (typeof value.contextHash === "string" && /^[a-f0-9]{64}$/.test(value.contextHash))) &&
      record(execution) &&
      execution.id === value.executionId &&
      execution.agentId === value.agentId &&
      execution.conversationId === value.conversationId &&
      Number.isSafeInteger(execution.attempts) &&
      (execution.attempts as number) >= 0 &&
      [
        "queued",
        "running",
        "retrying",
        "completed",
        "failed",
        "cancelled",
        "paused",
        "unknown",
        "configuration-blocked",
      ].includes(execution.status as string) &&
      [execution.output, execution.error].every(
        (text) => text === undefined || (typeof text === "string" && Buffer.byteLength(text, "utf8") <= 4_000_000),
      )
    );
  }
  if (action === "createProject" || action === "updateProject")
    return (
      projectMutationReply(value) &&
      value.projectId === target &&
      value.kind === (action === "createProject" ? "create" : "update")
    );
  if (action === "respond") return value.submitted === true || value.responded === true;
  if (action === "bindEngineConfiguration")
    return value.agentId === target && (value.configurationId === null || uuid(value.configurationId));
  if (value.id !== target) return false;
  if (action === "createAgent") return ["codex", "claude"].includes(value.engine as string);
  if (action === "createEngineConfiguration")
    return ["codex", "claude"].includes(value.engine as string) && Number.isSafeInteger(value.revision);
  if (action === "createConversation" || action === "changeDirectory")
    return id(value.agentId) && typeof value.cwd === "string";
  if (action === "steerMessage") return ["sending", "accepted", "rejected", "unknown"].includes(value.state as string);
  return (
    id(value.conversationId) &&
    (value.images === undefined || validConversationImages(value.images)) &&
    (value.knowledgeReferences === undefined || validKnowledgeReferences(value.knowledgeReferences)) &&
    [
      "queued",
      "running",
      "retrying",
      "completed",
      "failed",
      "cancelled",
      "paused",
      "unknown",
      "configuration-blocked",
    ].includes(value.status as string)
  );
}
export function resultRef(value: Record<string, unknown>): RemoteResultRef {
  if (isExecutionPreferencesReceipt(value))
    return {
      id: value.intent.id,
      ...("agentId" in value.intent
        ? { agentId: value.intent.agentId }
        : { conversationId: value.intent.conversationId }),
      revision: value.applied.revision,
      state: "accepted",
    };
  if (record(value.intent) && typeof value.intent.id === "string" && conversationStartReply(value, value.intent.id))
    return {
      id: value.execution.id,
      conversationId: value.conversation.id,
      agentId: value.conversation.agentId,
      state: "accepted",
    };
  if (projectMutationReply(value)) return { id: value.project.id, revision: value.project.revision };
  const reference: Record<string, unknown> = {};
  for (const key of ["id", "agentId", "conversationId", "configurationId"])
    if (id(value[key]) || (key === "configurationId" && value[key] === null)) reference[key] = value[key];
  if (Number.isSafeInteger(value.revision) && (value.revision as number) > 0) reference.revision = value.revision;
  for (const key of ["status", "state"])
    if (
      typeof value[key] === "string" &&
      [
        "queued",
        "running",
        "retrying",
        "completed",
        "failed",
        "cancelled",
        "unknown",
        "paused",
        "sending",
        "accepted",
        "rejected",
        "responding",
        "submitted",
        "resolved",
      ].includes(value[key])
    )
      reference[key] = value[key];
  if (typeof value.responded === "boolean") reference.responded = value.responded;
  return reference;
}

export function preferencesReply(value: unknown): boolean {
  return (
    record(value) &&
    Object.keys(value).sort().join(",") === "defaultAgentId,defaultCwd,onboardingHandled,revision" &&
    Number.isSafeInteger(value.revision) &&
    (value.revision as number) >= 0 &&
    (value.defaultAgentId === null || id(value.defaultAgentId)) &&
    typeof value.defaultCwd === "string" &&
    isAbsolute(value.defaultCwd) &&
    value.defaultCwd.length <= 4096 &&
    typeof value.onboardingHandled === "boolean"
  );
}
export function conversationStartReply(
  value: unknown,
  target: string,
): value is import("@cwb/runtime-core").ConversationStartReceipt & { state: "accepted" } {
  if (
    !record(value) ||
    Object.keys(value).sort().join(",") !== "conversation,execution,intent,resolved,state" ||
    Buffer.byteLength(JSON.stringify(value), "utf8") > 6_000_000 ||
    value.state !== "accepted" ||
    !record(value.intent) ||
    !record(value.resolved) ||
    !record(value.conversation) ||
    !record(value.execution)
  )
    return false;
  const { intent, resolved, conversation, execution } = value;
  return (
    Object.keys(intent).every((key) =>
      [
        "id",
        "conversationId",
        "executionId",
        "agentId",
        "projectId",
        "cwd",
        "preferencesRevision",
        "input",
        "images",
        "initialExecutionPreferences",
        "pathReferences",
      ].includes(key),
    ) &&
    (intent.initialExecutionPreferences === undefined ||
      validExecutionPreferences(intent.initialExecutionPreferences)) &&
    (intent.initialExecutionPreferences === undefined ||
      (validConversationExecutionPreferences(resolved.executionPreferences) &&
        resolved.executionPreferences.revision === 0 &&
        resolved.executionPreferences.model === intent.initialExecutionPreferences.model &&
        resolved.executionPreferences.reasoningEffort === intent.initialExecutionPreferences.reasoningEffort)) &&
    (conversation.executionPreferences === undefined ||
      validConversationExecutionPreferences(conversation.executionPreferences)) &&
    (intent.pathReferences === undefined || validFirstConversationPathReferences(intent.pathReferences)) &&
    intent.id === target &&
    id(intent.conversationId) &&
    id(intent.executionId) &&
    (intent.images === undefined || validFirstConversationImages(intent.images)) &&
    (execution.images === undefined || validFirstConversationImages(execution.images)) &&
    sameConversationImages(intent.images, execution.images) &&
    typeof intent.input === "string" &&
    (intent.pathReferences === undefined || execution.input === intent.input) &&
    (!!intent.input.trim() || !!intent.images?.length) &&
    intent.input.length <= 1_000_000 &&
    resolved.id === intent.conversationId &&
    conversation.id === intent.conversationId &&
    execution.id === intent.executionId &&
    execution.conversationId === conversation.id &&
    execution.agentId === conversation.agentId &&
    resolved.agentId === conversation.agentId &&
    resolved.cwd === conversation.cwd &&
    resolved.projectId === conversation.projectId &&
    id(conversation.agentId) &&
    typeof conversation.cwd === "string" &&
    isAbsolute(conversation.cwd) &&
    (intent.agentId === undefined || intent.agentId === conversation.agentId) &&
    (intent.projectId === undefined || intent.projectId === conversation.projectId) &&
    (intent.cwd === undefined || intent.cwd === conversation.cwd) &&
    typeof conversation.title === "string" &&
    Number.isSafeInteger(conversation.titleRevision) &&
    [
      "queued",
      "running",
      "retrying",
      "completed",
      "failed",
      "cancelled",
      "paused",
      "unknown",
      "configuration-blocked",
    ].includes(execution.status as string)
  );
}
