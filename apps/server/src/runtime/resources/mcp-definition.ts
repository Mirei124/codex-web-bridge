import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import type { McpResourceSummary } from "@cwb/runtime-core";

/** Server-private definitions. Never include these in snapshot/events or engine CLI overrides. */
export type McpDefinition = {
  readonly id: string;
  readonly revision: number;
  readonly name: string;
  readonly kind: "mcp";
  readonly description?: string;
} & (
  | {
      readonly transport: "stdio";
      readonly command: string;
      readonly args: string[];
      readonly env: Record<string, string>;
    }
  | { readonly transport: "http"; readonly url: string; readonly headers: Record<string, string> }
);

export class ResourceError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
  }
}
export const resourceId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
export const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, limit: number): value is string =>
  typeof value === "string" && value.length <= limit && !/[\r\n\0]/.test(value);
const nativeText = (value: unknown, limit: number): value is string =>
  typeof value === "string" && value.length <= limit && !value.includes("\0");
const commandName = (value: string): boolean => /^[A-Za-z0-9_][A-Za-z0-9_.+-]*$/.test(value);

function stringMap(value: unknown, headers: boolean): value is Record<string, string> {
  if (!record(value) || Object.keys(value).length > 100) return false;
  const names = new Set<string>();
  return Object.entries(value).every(([key, item]) => {
    const normalized = headers ? key.toLowerCase() : key;
    if (
      names.has(normalized) ||
      !(headers ? text(item, 16_384) : nativeText(item, 16_384)) ||
      !(headers ? /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,200}$/ : /^[A-Za-z_][A-Za-z0-9_]{0,199}$/).test(key) ||
      ["__proto__", "prototype", "constructor"].includes(key)
    )
      return false;
    names.add(normalized);
    return true;
  });
}

/** Strict common native subset: unsupported cwd/SSE/OAuth fields are rejected, not discarded. */
export function validMcpDefinition(value: unknown): value is McpDefinition {
  if (
    !record(value) ||
    !resourceId(value.id) ||
    !Number.isSafeInteger(value.revision) ||
    (value.revision as number) < 1 ||
    value.kind !== "mcp" ||
    !text(value.name, 200) ||
    !value.name.trim() ||
    (value.description !== undefined && !text(value.description, 1024))
  )
    return false;
  const common = ["id", "revision", "name", "kind", "transport", "description"];
  let secrets: string[];
  if (value.transport === "stdio") {
    if (
      Object.keys(value).some((key) => ![...common, "command", "args", "env"].includes(key)) ||
      !text(value.command, 4096) ||
      !(isAbsolute(value.command) || commandName(value.command)) ||
      !Array.isArray(value.args) ||
      value.args.length > 100 ||
      !value.args.every((item) => nativeText(item, 16_384)) ||
      !stringMap(value.env, false)
    )
      return false;
    secrets = mcpSecretValues(value as McpDefinition);
  } else if (value.transport === "http") {
    if (
      Object.keys(value).some((key) => ![...common, "url", "headers"].includes(key)) ||
      !text(value.url, 8192) ||
      !stringMap(value.headers, true)
    )
      return false;
    try {
      const url = new URL(value.url);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
        return false;
    } catch {
      return false;
    }
    secrets = mcpSecretValues(value as McpDefinition);
  } else return false;
  // Names are public; users must not accidentally place a private value in them.
  const name = value.name;
  return !secrets.some(
    (secret) =>
      secret.length >= 4 &&
      (name.includes(secret) || (typeof value.description === "string" && value.description.includes(secret))),
  );
}

export function summarizeMcp(value: McpDefinition): McpResourceSummary {
  return {
    id: value.id,
    revision: value.revision,
    name: value.name,
    kind: "mcp",
    ...(value.description === undefined ? {} : { description: value.description }),
    transport: value.transport,
    ...(value.transport === "http" ? { endpointOrigin: new URL(value.url).origin } : {}),
    environmentKeys: value.transport === "stdio" ? Object.keys(value.env) : [],
    headerNames: value.transport === "http" ? Object.keys(value.headers) : [],
  };
}

/** Resolve at execution start; PATH entries are literal absolute directories, never shell commands. */
export async function resolveMcpCommand(command: string, path: string): Promise<string> {
  return resolveMcpCommandSync(command, path);
}

export function resolveMcpCommandSync(command: string, path: string): string {
  if (!text(command, 4096) || !(isAbsolute(command) || commandName(command)))
    throw new ResourceError("MCP 命令必须是绝对路径或简单命令名称。");
  const candidates = isAbsolute(command)
    ? [command]
    : path
        .split(delimiter)
        .filter(isAbsolute)
        .map((dir) => join(dir, command));
  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK);
      const resolved = realpathSync(candidate);
      if (statSync(resolved).isFile()) return resolved;
    } catch {
      /* Continue literal PATH lookup. */
    }
  }
  throw new ResourceError("MCP 可执行文件不存在或不可执行，请检查命令与设备 PATH。", 422);
}

/** Output protection, not a filesystem/permission boundary. Header values are always private. */
export function mcpSecretValues(value: McpDefinition): string[] {
  if (value.transport === "http")
    return [
      ...new Set(
        [
          value.url,
          ...Object.values(value.headers),
          ...Object.entries(value.headers).flatMap(([name, item]) =>
            name.toLowerCase() === "authorization" && /^Bearer\s+/i.test(item) ? [item.replace(/^Bearer\s+/i, "")] : [],
          ),
        ].filter(Boolean),
      ),
    ];
  return Object.entries(value.env)
    .filter(
      ([name, item]) =>
        item &&
        (/(?:KEY|TOKEN|SECRET|PASS|AUTH|CREDENTIAL)/i.test(name) || !/^(?:0|1|true|false|on|off|yes|no)$/i.test(item)),
    )
    .map(([, item]) => item);
}
