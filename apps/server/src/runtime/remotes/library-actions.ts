import { isAgentAvatar, isAgentProfileUpdate, isAgentMemoryUndoInput } from "@cwb/runtime-core";
import { createHash } from "node:crypto";
const requireHash = (text: string) => createHash("sha256").update(text).digest("hex");
import { agentDocumentReply } from "./agent-document-replies.js";
import type { RemoteAction } from "@cwb/runtime-core";
import {
  isNativeMcpImportReceipt,
  isMcpResourceTestResult,
  isKnowledgeDocumentId,
  isNewKnowledgeDocumentId,
  knowledgeDocumentRoute,
  isKnowledgePinUpdate,
  isKnowledgeHistoryRequest,
  isKnowledgeHistoryRead,
  sameKnowledgePins,
} from "@cwb/runtime-core";
import { record, uuid, RemoteError } from "./types.js";
import { skillReply, mcpReply, selectionReply, documentReply, knowledgePinsReply } from "./library-replies.js";
function object(v: unknown, keys: string[]) {
  if (!record(v) || Object.keys(v).some((k) => !keys.includes(k)))
    throw new RemoteError("远端资源请求包含不支持的字段。", 400);
  return v;
}
const needId = (v: unknown): string => {
  if (typeof v !== "string" || !/^[-_A-Za-z0-9]{1,100}$/.test(v)) throw new RemoteError("目标ID无效。", 400);
  return v;
};
export const libraryActions = new Set<RemoteAction>([
  "confirmMcpImport",
  "updateAgentProfile",
  "setAgentArchived",
  "setAgentPaused",
  "saveAgentDocument",
  "undoAgentMemory",
  "createSkill",
  "updateSkill",
  "restoreDiscoveredSkill",
  "removeSkill",
  "createMcp",
  "updateMcp",
  "testMcp",
  "removeMcp",
  "selectAgentResources",
  "createKnowledge",
  "saveKnowledge",
  "pinKnowledge",
  "knowledgeHistory",
]);
export function libraryAction(
  action: RemoteAction,
  input: unknown,
  parameter?: string,
  selected?: (id: string, purpose?: "cwd" | "skill") => string,
) {
  const target = () => needId(parameter);
  if (action === "confirmMcpImport") {
    const value = object(input, ["source", "previewId"]);
    if (!["codex", "claude", "json"].includes(value.source as string) || !uuid(value.previewId))
      throw new RemoteError("MCP 预览身份无效。", 400);
    return {
      path: `/resources/mcp-imports/${value.previewId}/confirm`,
      body: undefined,
      target: value.previewId as string,
    };
  }
  if (action === "setAgentPaused") {
    const value = object(input, ["paused"]);
    if (typeof value.paused !== "boolean") throw new RemoteError("Agent 暂停请求无效。", 400);
    return { path: `/agents/${encodeURIComponent(target())}/pause`, target: target(), body: { paused: value.paused } };
  }
  if (action === "updateAgentProfile") {
    const { profile } = object(input, ["profile"]);
    if (!isAgentProfileUpdate(profile)) throw new RemoteError("Agent 资料请求无效。", 400);
    return { path: `/agents/${encodeURIComponent(target())}/profile`, target: target(), body: { ...profile } };
  }
  if (action === "setAgentArchived") {
    const value = object(input, ["archived"]);
    if (typeof value.archived !== "boolean") throw new RemoteError("Agent 归档请求无效。", 400);
    return {
      path: `/agents/${encodeURIComponent(target())}/archive`,
      target: target(),
      body: { archived: value.archived },
    };
  }
  if (action === "undoAgentMemory") {
    if (!isAgentMemoryUndoInput(input)) throw new RemoteError("Agent 记忆撤销请求无效。", 400);
    return { path: `/agents/${encodeURIComponent(target())}/memory/undo`, target: target(), body: { ...input } };
  }
  if (action === "saveAgentDocument") {
    const v = object(input, ["field", "expectedHash", "text"]);
    if (
      !["prompt", "memory", "memory-settings"].includes(v.field as string) ||
      typeof v.expectedHash !== "string" ||
      !/^[a-f0-9]{64}$/.test(v.expectedHash) ||
      typeof v.text !== "string" ||
      Buffer.byteLength(v.text, "utf8") > 1000000
    )
      throw new RemoteError("Agent文档字段、基线或正文无效。", 400);
    const { field, ...body } = v;
    return { path: `/agents/${encodeURIComponent(target())}/documents/${field}`, target: target(), body };
  }
  if (action === "restoreDiscoveredSkill") {
    object(input, []);
    return {
      path: `/resources/native-discovery/skills/${encodeURIComponent(target())}/restore`,
      body: undefined,
      target: target(),
    };
  }
  if (action === "testMcp") {
    const value = object(input, ["expectedRevision"]);
    if (!Number.isSafeInteger(value.expectedRevision) || (value.expectedRevision as number) < 1)
      throw new RemoteError("MCP 版本无效。", 400);
    return { path: `/resources/mcp/${encodeURIComponent(target())}/test`, target: target(), body: value };
  }
  if (action === "removeSkill" || action === "removeMcp") {
    const value = object(input, ["agentIds"]);
    if (value.agentIds !== undefined) {
      if (
        !Array.isArray(value.agentIds) ||
        value.agentIds.length > 10000 ||
        new Set(value.agentIds).size !== value.agentIds.length
      )
        throw new RemoteError("受影响 Agent 清单无效。", 400);
      return {
        path: `/resources/${action === "removeSkill" ? "skills" : "mcp"}/${encodeURIComponent(target())}/remove`,
        target: target(),
        body: { agentIds: value.agentIds.map(needId) },
      };
    }
    return {
      path: `/resources/${action === "removeSkill" ? "skills" : "mcp"}/${encodeURIComponent(target())}`,
      body: undefined,
      target: target(),
      method: "DELETE" as const,
    };
  }
  if (action === "createSkill" || action === "updateSkill") {
    const create = action === "createSkill",
      o = object(input, [create ? "skill" : "patch"]),
      v = object(
        o[create ? "skill" : "patch"],
        create ? ["id", "name", "selectionId"] : ["name", "expectedRevision", "selectionId"],
      );
    if ((create || v.selectionId !== undefined) && !uuid(v.selectionId))
      throw new RemoteError("请使用Skill专用目录选择。", 400);
    const { selectionId, ...rest } = v;
    return {
      path: create ? "/resources/skills" : `/resources/skills/${encodeURIComponent(target())}/edit`,
      body: {
        ...rest,
        ...(selectionId === undefined ? {} : { sourceRoot: selected?.(selectionId as string, "skill") }),
      },
      target: create ? needId(v.id) : target(),
    };
  }
  if (action === "createMcp" || action === "updateMcp") {
    const create = action === "createMcp",
      o = object(input, [create ? "resource" : "patch"]),
      v = object(o[create ? "resource" : "patch"], [
        "name",
        "description",
        "command",
        "args",
        "env",
        "url",
        "headers",
        ...(create ? ["id", "transport"] : ["expectedRevision"]),
      ]);
    return {
      path: create ? "/resources/mcp" : `/resources/mcp/${encodeURIComponent(target())}/edit`,
      body: v,
      target: create ? needId(v.id) : target(),
    };
  }
  if (action === "selectAgentResources") {
    const v = object(input, ["expectedRevision", "resourceIds"]);
    return { path: `/agents/${encodeURIComponent(target())}/resources`, body: v, target: target() };
  }
  if (action === "knowledgeHistory") {
    const { command } = object(input, ["command"]);
    if (!isKnowledgeHistoryRequest(command) || isKnowledgeHistoryRead(command) || !("key" in command))
      throw new RemoteError("知识库历史操作无效。", 400);
    return { path: "/knowledge/history", body: { ...command }, target: command.key };
  }
  if (action === "pinKnowledge") {
    const { pins } = object(input, ["pins"]);
    if (!isKnowledgePinUpdate(pins)) throw new RemoteError("知识库固定范围无效。", 400);
    return { path: "/knowledge/pins", body: { ...pins }, target: pins.id };
  }
  if (action === "createKnowledge" || action === "saveKnowledge") {
    const create = action === "createKnowledge",
      o = object(input, ["document"]),
      v = object(o.document, create ? ["id", "text"] : ["expectedHash", "text"]);
    if (typeof v.text !== "string" || Buffer.byteLength(v.text, "utf8") > 1000000)
      throw new RemoteError("知识库正文无效。", 400);
    const id = create ? v.id : parameter;
    if (!isKnowledgeDocumentId(id) || (create && !isNewKnowledgeDocumentId(id)))
      throw new RemoteError("文档路径无效。", 400);
    return {
      path: create ? "/knowledge/documents" : knowledgeDocumentRoute(id),
      body: v,
      target: id,
    };
  }
  throw new RemoteError("不支持的资源动作。", 400);
}
export function libraryResult(action: RemoteAction, target: string, value: unknown, input?: unknown) {
  if (action === "confirmMcpImport") {
    if (
      !isNativeMcpImportReceipt(value) ||
      value.state !== "confirmed" ||
      value.previewId !== target ||
      value.source !== (input as { source: string }).source
    )
      throw new RemoteError("远端 MCP 确认回执无效。", 502);
    return structuredClone(value);
  }
  if (action === "undoAgentMemory") {
    const v = object(value, ["key", "id", "state"]);
    if (!isAgentMemoryUndoInput(input) || v.key !== input.key || v.id !== input.id || v.state !== "applied")
      throw new RemoteError("远端记忆撤销回执无效。", 502);
    return { key: input.key, id: input.id, state: "applied" };
  }
  if (action === "saveAgentDocument") {
    const v = object(input, ["field", "expectedHash", "text"]),
      result = agentDocumentReply(value, v.field as "prompt" | "memory" | "memory-settings");
    if (result.hash !== requireHash(v.text as string)) throw Error("Agent文档保存回执正文与提交不符。");
    return result;
  }
  if (action === "createSkill" || action === "updateSkill") {
    const v = skillReply(value);
    if (v.id !== target) throw Error();
    return v;
  }
  if (action === "createMcp" || action === "updateMcp") {
    const v = mcpReply(value);
    if (v.id !== target) throw Error();
    return v;
  }
  if (action === "selectAgentResources") return selectionReply(value, target);
  if (action === "knowledgeHistory") {
    const { command } = object(input, ["command"]);
    if (!isKnowledgeHistoryRequest(command)) throw Error("Invalid history receipt");
    const reply = object(value, ["document"]);
    if (command.action === "move" || command.action === "restore") {
      if (!record(reply.document) || !isKnowledgeDocumentId(reply.document.id)) throw Error("Invalid document receipt");
      const document = documentReply(reply.document, command.destination ?? reply.document.id);
      if (document.historyKey !== target || !document.version) throw Error("Invalid document history identity");
      return { document };
    }
    if (Object.keys(reply).length) throw Error("Unexpected history receipt");
    return {};
  }
  if (action === "pinKnowledge") {
    const result = knowledgePinsReply(value, target);
    const { pins } = object(input, ["pins"]);
    if (
      !isKnowledgePinUpdate(pins) ||
      !sameKnowledgePins(pins, result) ||
      ![pins.expectedRevision, pins.expectedRevision + 1].includes(result.revision)
    )
      throw new RemoteError("Worker 固定范围回执与原请求不符。", 502);
    return result;
  }
  if (action === "createKnowledge" || action === "saveKnowledge") return documentReply(value, target);
  if ((action === "removeSkill" || action === "removeMcp") && record(value) && value.deleted === true)
    return { deleted: true as const };
  if (action === "restoreDiscoveredSkill" && record(value) && value.restored === true)
    return { restored: true as const };
  if (action === "testMcp" && isMcpResourceTestResult(value)) return structuredClone(value);
  if (
    (action === "updateAgentProfile" || action === "setAgentPaused" || action === "setAgentArchived") &&
    record(value) &&
    value.id === target &&
    ["codex", "claude"].includes(value.engine as string) &&
    (value.name === undefined || (typeof value.name === "string" && value.name.length <= 100)) &&
    (value.manuallyPaused === undefined || typeof value.manuallyPaused === "boolean") &&
    (value.avatar === undefined || isAgentAvatar(value.avatar)) &&
    (value.profileRevision === undefined ||
      (typeof value.profileRevision === "number" &&
        Number.isSafeInteger(value.profileRevision) &&
        value.profileRevision >= 0)) &&
    (value.archived === undefined || typeof value.archived === "boolean")
  )
    return {
      id: target,
      engine: value.engine as string,
      name: value.name as string | undefined,
      avatar: value.avatar as string | undefined,
      profileRevision: value.profileRevision as number | undefined,
      manuallyPaused: value.manuallyPaused === true,
      archived: value.archived === true,
    };
  throw Error("Invalid resource result");
}
