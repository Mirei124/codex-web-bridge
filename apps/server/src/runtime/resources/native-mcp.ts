import { parse } from "smol-toml";
import { record, ResourceError, validMcpDefinition, type McpDefinition } from "./mcp-definition.js";

export type NativeResourceSource = "codex" | "claude";
export interface ParsedNativeMcp {
  readonly ordinal: number;
  readonly key: string;
  readonly value?: McpDefinition;
  readonly reason?: "unsupported" | "invalid" | "missing-variable" | "disabled";
}
class MissingVariable extends Error {}
const environmentValue = (env: Readonly<NodeJS.ProcessEnv>, name: string): string | undefined =>
  Object.hasOwn(env, name) && typeof env[name] === "string" ? env[name] : undefined;
const assign = (target: Record<string, string>, key: string, value: string) =>
  Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });
/** Environment expansion is data substitution, never a shell/helper invocation. */
function expand(text: string, env: Readonly<NodeJS.ProcessEnv>) {
  return text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_all, key: string, fallback?: string) => {
    const value = environmentValue(env, key) ?? fallback;
    if (value === undefined) throw new MissingVariable();
    return value;
  });
}
function map(value: unknown, env: Readonly<NodeJS.ProcessEnv>, expandValues: boolean): Record<string, string> {
  if (!record(value) || Object.values(value).some((item) => typeof item !== "string")) throw new Error();
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, expandValues ? expand(item as string, env) : (item as string)]),
  );
}
export function parseNativeMcp(
  text: string,
  source: NativeResourceSource | "json",
  id: (key: string) => string,
  env: Readonly<NodeJS.ProcessEnv>,
): ParsedNativeMcp[] {
  let document: unknown;
  try {
    document = source === "codex" ? parse(text, { unsafeKeyBehaviour: "throw" }) : JSON.parse(text);
  } catch {
    throw new ResourceError("原生 MCP 配置无法安全解析，未显示可能包含凭据的原文。", 422);
  }
  if (!record(document)) throw new ResourceError("原生 MCP 配置必须是对象。", 422);
  const servers =
    source === "json" && !Object.hasOwn(document, "mcpServers")
      ? document
      : document[source === "codex" ? "mcp_servers" : "mcpServers"];
  if (servers === undefined) return [];
  if (!record(servers) || Object.keys(servers).length > 200)
    throw new ResourceError("原生 MCP 项目格式无效或超过数量限制。", 422);
  return Object.entries(servers).map(([key, raw], ordinal) => {
    const base = { key, ordinal: ordinal + 1 };
    if (!record(raw)) return { ...base, reason: "invalid" as const };
    const stdio =
      source === "codex"
        ? raw.command !== undefined
        : raw.type === "stdio" || (raw.type === undefined && (source !== "json" || raw.url === undefined));
    const allowed =
      source === "codex"
        ? [
            "description",
            "command",
            "args",
            "env",
            "env_vars",
            "url",
            "http_headers",
            "env_http_headers",
            "bearer_token_env_var",
            "enabled",
          ]
        : ["type", "description", "command", "args", "env", "url", "headers"];
    if (Object.keys(raw).some((name) => !allowed.includes(name))) return { ...base, reason: "unsupported" as const };
    if (raw.enabled === false) return { ...base, reason: "disabled" as const };
    if (raw.enabled !== undefined && raw.enabled !== true) return { ...base, reason: "invalid" as const };
    if (source !== "codex" && ![undefined, "stdio", "http", "streamable-http"].includes(raw.type as string | undefined))
      return { ...base, reason: "unsupported" as const };
    try {
      const literal = (value: unknown) => {
        if (typeof value !== "string") throw new Error();
        return source === "claude" ? expand(value, env) : value;
      };
      if (raw.description !== undefined && typeof raw.description !== "string") throw Error();
      const description = raw.description === undefined ? {} : { description: raw.description };
      let value: McpDefinition;
      if (stdio) {
        if (
          raw.url !== undefined ||
          raw.headers !== undefined ||
          raw.http_headers !== undefined ||
          raw.env_http_headers !== undefined ||
          raw.bearer_token_env_var !== undefined
        )
          throw new Error();
        const args = raw.args ?? [];
        if (!Array.isArray(args)) throw new Error();
        const environment = map(raw.env ?? {}, env, source === "claude");
        if (raw.env_vars !== undefined) {
          if (!Array.isArray(raw.env_vars) || raw.env_vars.length > 100) throw new Error();
          for (const name of raw.env_vars) {
            if (typeof name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error();
            const inherited = environmentValue(env, name);
            if (inherited === undefined) throw new MissingVariable();
            assign(environment, name, inherited);
          }
        }
        value = {
          id: id(key),
          revision: 1,
          kind: "mcp",
          name: key,
          ...description,
          transport: "stdio",
          command: literal(raw.command),
          args: args.map(literal),
          env: environment,
        };
      } else {
        if (raw.command !== undefined || raw.args !== undefined || raw.env !== undefined || raw.env_vars !== undefined)
          throw new Error();
        const headers = map((source === "codex" ? raw.http_headers : raw.headers) ?? {}, env, source === "claude");
        if (raw.env_http_headers !== undefined) {
          const names = map(raw.env_http_headers, env, false);
          for (const [header, name] of Object.entries(names)) {
            const inherited = environmentValue(env, name);
            if (inherited === undefined) throw new MissingVariable();
            assign(headers, header, inherited);
          }
        }
        if (raw.bearer_token_env_var !== undefined) {
          if (typeof raw.bearer_token_env_var !== "string") throw new Error();
          const token = environmentValue(env, raw.bearer_token_env_var);
          if (token === undefined) throw new MissingVariable();
          if (Object.keys(headers).some((name) => name.toLowerCase() === "authorization")) throw new Error();
          headers.Authorization = "Bearer " + token;
        }
        value = {
          id: id(key),
          revision: 1,
          kind: "mcp",
          name: key,
          ...description,
          transport: "http",
          url: literal(raw.url),
          headers,
        };
      }
      if (!validMcpDefinition(value)) throw new Error();
      return { ...base, value };
    } catch (error) {
      return {
        ...base,
        reason: error instanceof MissingVariable ? ("missing-variable" as const) : ("invalid" as const),
      };
    }
  });
}
