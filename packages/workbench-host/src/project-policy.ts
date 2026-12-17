import type { CreateProjectInput, UpdateProjectInput } from "@cwb/runtime-core";
import { executionId } from "./bridge-policy.js";
class InvalidProjectInput extends Error {
  readonly statusCode = 400;
}
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new InvalidProjectInput("项目请求包含不支持的字段。");
  return value as Record<string, unknown>;
}
function name(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 100 || /[\u0000-\u001f\u007f]/.test(value))
    throw new InvalidProjectInput("请填写有效的项目名称或分组。");
  return value;
}
function directory(value: unknown, selected: ReadonlySet<string>): string {
  if (typeof value !== "string" || !selected.has(value))
    throw new InvalidProjectInput("请先使用本机目录选择器选择项目目录。");
  return value;
}
export function createProjectInput(value: unknown, selected: ReadonlySet<string>): CreateProjectInput {
  const input = object(value, ["requestId", "id", "name", "cwd", "group", "defaultAgentId"]);
  return {
    id: executionId(input.id),
    requestId: executionId(input.requestId),
    name: name(input.name),
    cwd: directory(input.cwd, selected),
    ...(input.group === undefined ? {} : { group: name(input.group) }),
    ...(input.defaultAgentId === undefined ? {} : { defaultAgentId: executionId(input.defaultAgentId) }),
  };
}
export function updateProjectInput(value: unknown, selected: ReadonlySet<string>): UpdateProjectInput & { id: string } {
  const input = object(value, [
    "requestId",
    "id",
    "expectedRevision",
    "name",
    "cwd",
    "group",
    "archived",
    "defaultAgentId",
  ]);
  if (!Number.isSafeInteger(input.expectedRevision) || (input.expectedRevision as number) < 1)
    throw new InvalidProjectInput("项目版本无效。");
  if (input.archived !== undefined && typeof input.archived !== "boolean")
    throw new InvalidProjectInput("项目归档状态无效。");
  if (![input.name, input.cwd, input.group, input.archived, input.defaultAgentId].some((value) => value !== undefined))
    throw new InvalidProjectInput("请提供要更新的项目内容。");
  return {
    id: executionId(input.id),
    requestId: executionId(input.requestId),
    expectedRevision: input.expectedRevision as number,
    ...(input.name === undefined ? {} : { name: name(input.name) }),
    ...(input.cwd === undefined ? {} : { cwd: directory(input.cwd, selected) }),
    ...(input.group === undefined ? {} : { group: input.group === null ? null : name(input.group) }),
    ...(input.archived === undefined ? {} : { archived: input.archived as boolean }),
    ...(input.defaultAgentId === undefined
      ? {}
      : { defaultAgentId: input.defaultAgentId === null ? null : executionId(input.defaultAgentId) }),
  };
}
