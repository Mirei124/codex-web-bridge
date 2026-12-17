import { traceIdentityText } from "./trace-contracts.js";

export const traceToolLimit = 128;
export const traceBaseInstructionLimit = 32_768;
export interface TraceCatalogTool {
  name: string;
  source: "codex-mcp" | "claude-init";
  server?: string;
}

export interface NativeTraceContext {
  executionId: string;
  attempt: number;
  nativeThreadId: string;
  nativeTurnId: string;
  tools?: readonly TraceCatalogTool[];
  limited: boolean;
}

export interface TraceContext {
  attempt: number;
  engine: "codex" | "claude";
  applicationPrompt: boolean;
  tools?: readonly TraceCatalogTool[];
  limited: boolean;
  preset?: "claude_code";
  baseInstructions?: { text: string; truncated: boolean };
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

export function isNativeTraceContext(value: unknown): value is NativeTraceContext {
  return (
    object(value) &&
    exact(value, ["executionId", "attempt", "nativeThreadId", "nativeTurnId", "tools", "limited"]) &&
    [value.executionId, value.nativeThreadId, value.nativeTurnId].every(traceIdentityText) &&
    Number.isSafeInteger(value.attempt) &&
    Number(value.attempt) > 0 &&
    typeof value.limited === "boolean" &&
    (value.tools === undefined || validTools(value.tools))
  );
}

export function isTraceContext(value: unknown): value is TraceContext {
  if (
    !object(value) ||
    !exact(value, ["attempt", "engine", "applicationPrompt", "tools", "limited", "preset", "baseInstructions"]) ||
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
