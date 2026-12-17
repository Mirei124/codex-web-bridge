import type { CodexClient, Json } from "@cwb/codex-client";
import {
  EngineFailure,
  traceToolLimit,
  traceToolName,
  type NativeMcpServer,
  type TraceCatalogTool,
} from "@cwb/runtime-core";

/** Inspect without starting a thread, then disable every inherited server before native connection. */
export async function mcpThreadConfiguration(
  client: CodexClient,
  cwd: string,
  selected: Readonly<Record<string, NativeMcpServer>>,
): Promise<Json> {
  const effective = await client.request<{ config: { mcp_servers?: Record<string, unknown> } }>("config/read", { cwd });
  const inherited = effective.config?.mcp_servers;
  if (inherited !== undefined && (!inherited || typeof inherited !== "object" || Array.isArray(inherited)))
    throw new EngineFailure("原生 MCP 配置无法核对，尚未提交模型回合。");
  const entries: Array<[string, Json]> = Object.keys(inherited ?? {}).map((name) => [name, { enabled: false }]);
  for (const [name, server] of Object.entries(selected)) {
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(name)) throw new EngineFailure("应用 MCP 标识无效。");
    entries.push([
      name,
      server.transport === "stdio"
        ? { enabled: true, command: server.command, args: [...server.args], env: { ...server.env } }
        : { enabled: true, url: server.url, http_headers: { ...server.headers } },
    ]);
  }
  return { mcp_servers: Object.fromEntries(entries) };
}

/** Connected is valid even with an empty tool catalog; a tools/list error is not. */
export async function assertMcpReady(
  client: CodexClient,
  threadId: string,
  selected: Readonly<Record<string, NativeMcpServer>>,
): Promise<{ tools?: TraceCatalogTool[]; limited: boolean }> {
  const expected = new Set(Object.keys(selected)),
    deadline = Date.now() + 15_000;
  while (true) {
    const seen = new Set<string>(),
      cursors = new Set<string>();
    const tools: TraceCatalogTool[] = [];
    let cursor: string | undefined,
      waiting = false,
      limited = false,
      observed = expected.size === 0;
    do {
      const result = await client.request<{
        data: Array<{ name: string; runtimeStatus?: string | null; toolsError?: unknown; tools?: unknown }>;
        nextCursor?: string | null;
      }>("mcpServerStatus/list", { threadId, detail: "toolsAndAuthOnly", limit: 100, ...(cursor ? { cursor } : {}) });
      if (!Array.isArray(result.data)) throw new EngineFailure("MCP 连接状态无法核对，尚未提交模型回合。");
      for (const item of result.data) {
        if (seen.has(item.name)) throw new EngineFailure("MCP 状态包含重复标识。");
        seen.add(item.name);
        if (!expected.has(item.name)) {
          if (item.runtimeStatus !== "disabled") throw new EngineFailure("发现未启用的 MCP 连接，尚未提交模型回合。");
        } else if (["starting", "notStarted"].includes(item.runtimeStatus ?? "")) waiting = true;
        else if (item.runtimeStatus !== "connected" || item.toolsError != null)
          throw new EngineFailure("已启用的 MCP 未连接或工具加载失败，尚未提交模型回合。");
        else if (
          !item.tools ||
          typeof item.tools !== "object" ||
          Array.isArray(item.tools) ||
          !traceToolName(item.name)
        ) {
          limited = true;
        } else {
          observed = true;
          for (const name in item.tools) {
            if (!Object.hasOwn(item.tools, name)) continue;
            if (tools.length >= traceToolLimit) {
              limited = true;
              break;
            }
            if (traceToolName(name)) tools.push({ name, source: "codex-mcp", server: item.name });
            else limited = true;
          }
        }
      }
      const next = result.nextCursor;
      if (!next) break;
      if (cursors.has(next) || cursors.size >= 100) throw new EngineFailure("MCP 状态分页无法核对。");
      cursors.add(next);
      cursor = next;
    } while (true);
    if ([...expected].some((name) => !seen.has(name))) throw new EngineFailure("已启用的 MCP 未出现在原生连接列表中。");
    if (!waiting) return { ...(observed ? { tools } : {}), limited };
    if (Date.now() >= deadline) throw new EngineFailure("等待 MCP 连接超时，尚未提交模型回合。");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
