import type { McpResourceInput, McpResourceUpdate, SkillResourceInput, SkillResourceUpdate } from "@cwb/runtime-core";
import { engineConfigurationId, executionId } from "./bridge-policy.js";
class InvalidResourceRequest extends Error {
  readonly statusCode = 400;
}
function object(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !fields.includes(key))
  )
    throw new InvalidResourceRequest("资源请求包含不支持的字段。");
  return value as Record<string, unknown>;
}
function name(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 200)
    throw new InvalidResourceRequest("请填写有效的资源名称。");
  return value;
}
function revision(value: unknown, minimum = 1): number {
  if (!Number.isSafeInteger(value) || (value as number) < minimum)
    throw new InvalidResourceRequest("资源版本无效，请重新读取。");
  return value as number;
}
export function skillResourceInput(value: unknown, selected: ReadonlySet<string>): SkillResourceInput;
export function skillResourceInput(value: unknown, selected: ReadonlySet<string>, editing: true): SkillResourceUpdate;
export function skillResourceInput(
  value: unknown,
  selected: ReadonlySet<string>,
  editing = false,
): SkillResourceInput | SkillResourceUpdate {
  const input = object(value, ["id", "name", "sourceRoot", ...(editing ? ["expectedRevision"] : [])]);
  if (
    (!editing || input.sourceRoot !== undefined) &&
    (typeof input.sourceRoot !== "string" || !selected.has(input.sourceRoot))
  )
    throw new InvalidResourceRequest("请先使用 Skill 专用目录选择器选择来源。");
  const fields = {
    id: engineConfigurationId(input.id),
    name: name(input.name),
    ...(input.sourceRoot !== undefined ? { sourceRoot: input.sourceRoot as string } : {}),
  };
  return editing ? { ...fields, expectedRevision: revision(input.expectedRevision) } : (fields as SkillResourceInput);
}
function privateMap(value: unknown, headers: boolean, editing: boolean): Record<string, string | null> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length > 100)
    throw new InvalidResourceRequest("资源私密字段格式无效。");
  const names = new Set<string>();
  for (const [key, item] of Object.entries(value)) {
    if (
      names.has(headers ? key.toLowerCase() : key) ||
      !(headers ? /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,200}$/ : /^[A-Za-z_][A-Za-z0-9_]{0,199}$/).test(key) ||
      ["__proto__", "constructor", "prototype"].includes(key) ||
      (!(editing && item === null) &&
        (typeof item !== "string" || item.length > 16384 || (headers ? /[\r\n\0]/ : /\0/).test(item)))
    )
      throw new InvalidResourceRequest("资源私密字段名称或值无效。");
    names.add(headers ? key.toLowerCase() : key);
  }
  return value as Record<string, string | null>;
}
export function mcpResourceInput(value: unknown): McpResourceInput;
export function mcpResourceInput(value: unknown, editing: true): McpResourceUpdate;
export function mcpResourceInput(value: unknown, editing = false): McpResourceInput | McpResourceUpdate {
  const input = object(value, [
    "id",
    "name",
    "description",
    "command",
    "args",
    "env",
    "url",
    "headers",
    ...(editing ? ["expectedRevision"] : ["transport"]),
  ]);
  const fields: Record<string, unknown> = { id: engineConfigurationId(input.id), name: name(input.name) };
  if (input.description !== undefined) {
    if (typeof input.description !== "string" || input.description.length > 1024 || /[\r\n\0]/.test(input.description))
      throw new InvalidResourceRequest("MCP 简介格式无效。");
    fields.description = input.description;
  }
  if (!editing) {
    if (input.transport !== "stdio" && input.transport !== "http")
      throw new InvalidResourceRequest("请选择 stdio 或 HTTP 传输。");
    fields.transport = input.transport;
  } else fields.expectedRevision = revision(input.expectedRevision);
  if (input.command !== undefined) {
    if (
      typeof input.command !== "string" ||
      !input.command ||
      input.command.length > 4096 ||
      /[\r\n\0]/.test(input.command)
    )
      throw new InvalidResourceRequest("MCP 命令格式无效。");
    fields.command = input.command;
  }
  if (input.args !== undefined) {
    if (
      !Array.isArray(input.args) ||
      input.args.length > 100 ||
      input.args.some((item) => typeof item !== "string" || item.length > 16384 || item.includes("\0"))
    )
      throw new InvalidResourceRequest("MCP 参数必须是文本列表。");
    fields.args = input.args;
  }
  if (input.env !== undefined) fields.env = privateMap(input.env, false, editing);
  if (input.headers !== undefined) fields.headers = privateMap(input.headers, true, editing);
  if (input.url !== undefined) {
    if (typeof input.url !== "string" || !input.url || input.url.length > 8192 || /[\r\n\0]/.test(input.url))
      throw new InvalidResourceRequest("MCP HTTP 地址无效。");
    fields.url = input.url;
  }
  if (
    !editing &&
    ((input.transport === "stdio" && (!input.command || input.url !== undefined || input.headers !== undefined)) ||
      (input.transport === "http" &&
        (!input.url || input.command !== undefined || input.args !== undefined || input.env !== undefined)))
  )
    throw new InvalidResourceRequest("MCP 字段与传输方式不匹配。");
  return fields as unknown as McpResourceInput | McpResourceUpdate;
}
export function resourceSelectionInput(value: unknown) {
  const input = object(value, ["agentId", "expectedRevision", "resourceIds"]);
  if (
    typeof input.agentId !== "string" ||
    !/^[A-Za-z0-9_-]{1,100}$/.test(input.agentId) ||
    !Array.isArray(input.resourceIds) ||
    input.resourceIds.length > 100 ||
    new Set(input.resourceIds).size !== input.resourceIds.length
  )
    throw new InvalidResourceRequest("Agent 资源清单无效。");
  return {
    agentId: input.agentId,
    expectedRevision: revision(input.expectedRevision, 0),
    resourceIds: input.resourceIds.map(engineConfigurationId),
  };
}

export function skillRemovalInput(value: unknown): { id: string; agentIds: string[] } {
  const input = object(value, ["id", "agentIds"]);
  if (
    !Array.isArray(input.agentIds) ||
    input.agentIds.length > 10000 ||
    new Set(input.agentIds).size !== input.agentIds.length
  )
    throw new InvalidResourceRequest("受影响 Agent 清单无效。");
  return { id: engineConfigurationId(input.id), agentIds: input.agentIds.map(executionId) };
}

export function mcpTestInput(value: unknown): { id: string; expectedRevision: number } {
  const input = object(value, ["id", "expectedRevision"]);
  return { id: engineConfigurationId(input.id), expectedRevision: revision(input.expectedRevision) };
}
