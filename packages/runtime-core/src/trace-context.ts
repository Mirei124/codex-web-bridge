import { traceIdentityText } from "./trace-contracts.js";

export const traceToolLimit = 128;
export const traceBaseInstructionLimit = 32_768;
export interface TraceCatalogTool {
  name: string;
  source: "codex-mcp" | "claude-init";
  server?: string;
}

export const traceAttemptTextLimit = 128 * 1024;
export interface TraceMaterial {
  text: string;
  truncated: boolean;
}
export interface TraceAttemptInfo {
  cwd: string;
  startedAt: string;
  finishedAt?: string;
  state: "running" | "completed" | "cancelled" | "failed" | "unknown";
  nativeStarted: boolean;
  memoryIncluded: boolean;
  knowledge?: TraceMaterial;
}
export interface NativeTraceContext {
  executionId: string;
  attempt: number;
  nativeThreadId: string;
  nativeTurnId: string;
  tools?: readonly TraceCatalogTool[];
  limited: boolean;
  verifiedSkills?: readonly string[];
}

export interface TraceContext {
  attempt: number;
  engine: "codex" | "claude";
  applicationPrompt: boolean;
  tools?: readonly TraceCatalogTool[];
  limited: boolean;
  preset?: "claude_code";
  baseInstructions?: TraceMaterial;
  attemptInfo?: TraceAttemptInfo;
  prompt?: TraceMaterial;
  background?: TraceMaterial;
  verifiedSkills?: readonly string[];
}

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const exact = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).every((key) => keys.includes(key));

export const traceToolName = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_./:-]{1,128}$/.test(value);

function validTools(value: unknown, source?: TraceCatalogTool["source"]): value is TraceCatalogTool[] {
  return (
    Array.isArray(value) &&
    value.length <= traceToolLimit &&
    value.every(
      (tool) =>
        object(tool) &&
        exact(tool, ["name", "source", "server"]) &&
        traceToolName(tool.name) &&
        (tool.source === "codex-mcp"
          ? traceToolName(tool.server)
          : tool.source === "claude-init" && tool.server === undefined) &&
        (source === undefined || tool.source === source),
    )
  );
}

const isoDate = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= 40 &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const boundedText = (value: unknown, limit: number): value is string =>
  typeof value === "string" && value.length <= limit && new TextEncoder().encode(value).byteLength <= limit;
export function isTraceMaterial(value: unknown, limit = traceAttemptTextLimit): value is TraceMaterial {
  return (
    object(value) &&
    exact(value, ["text", "truncated"]) &&
    boundedText(value.text, limit) &&
    typeof value.truncated === "boolean"
  );
}
function validSkills(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= traceToolLimit && value.every(traceToolName);
}
export function isTraceAttemptInfo(value: unknown): value is TraceAttemptInfo {
  return (
    object(value) &&
    exact(value, ["cwd", "startedAt", "finishedAt", "state", "nativeStarted", "memoryIncluded", "knowledge"]) &&
    boundedText(value.cwd, 4096) &&
    isoDate(value.startedAt) &&
    ["running", "completed", "cancelled", "failed", "unknown"].includes(value.state as string) &&
    (value.finishedAt === undefined ||
      (isoDate(value.finishedAt) &&
        value.finishedAt >= value.startedAt &&
        ["completed", "cancelled", "failed"].includes(value.state as string))) &&
    typeof value.nativeStarted === "boolean" &&
    typeof value.memoryIncluded === "boolean" &&
    (value.knowledge === undefined || isTraceMaterial(value.knowledge))
  );
}

export function isNativeTraceContext(value: unknown): value is NativeTraceContext {
  return (
    object(value) &&
    exact(value, ["executionId", "attempt", "nativeThreadId", "nativeTurnId", "tools", "limited", "verifiedSkills"]) &&
    [value.executionId, value.nativeThreadId, value.nativeTurnId].every(traceIdentityText) &&
    Number.isSafeInteger(value.attempt) &&
    Number(value.attempt) > 0 &&
    typeof value.limited === "boolean" &&
    (value.tools === undefined || validTools(value.tools)) &&
    (value.verifiedSkills === undefined || validSkills(value.verifiedSkills))
  );
}

export function isTraceContext(value: unknown): value is TraceContext {
  if (
    !object(value) ||
    !exact(value, [
      "attempt",
      "engine",
      "applicationPrompt",
      "tools",
      "limited",
      "preset",
      "baseInstructions",
      "attemptInfo",
      "prompt",
      "background",
      "verifiedSkills",
    ]) ||
    (value.attemptInfo !== undefined && !isTraceAttemptInfo(value.attemptInfo)) ||
    (value.prompt !== undefined && !isTraceMaterial(value.prompt)) ||
    (value.background !== undefined && !isTraceMaterial(value.background)) ||
    (value.verifiedSkills !== undefined && !validSkills(value.verifiedSkills)) ||
    !Number.isSafeInteger(value.attempt) ||
    Number(value.attempt) <= 0 ||
    !(value.engine === "codex" || value.engine === "claude") ||
    typeof value.applicationPrompt !== "boolean" ||
    typeof value.limited !== "boolean" ||
    (value.tools !== undefined && !validTools(value.tools, value.engine === "codex" ? "codex-mcp" : "claude-init"))
  )
    return false;
  if (value.engine === "claude")
    return value.baseInstructions === undefined && (value.preset === undefined || value.preset === "claude_code");
  return (
    value.preset === undefined &&
    (value.baseInstructions === undefined ||
      (object(value.baseInstructions) &&
        exact(value.baseInstructions, ["text", "truncated"]) &&
        typeof value.baseInstructions.text === "string" &&
        new TextEncoder().encode(value.baseInstructions.text).byteLength <= traceBaseInstructionLimit &&
        typeof value.baseInstructions.truncated === "boolean"))
  );
}
