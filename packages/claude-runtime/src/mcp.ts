import type { McpServerConfig, Query } from "@anthropic-ai/claude-agent-sdk";
import { EngineFailure, type NativeMcpServer } from "@cwb/runtime-core";
import { closeSync, fsyncSync, openSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

/** SDK mcpServers serializes credentials into --mcp-config argv; pass a private file instead. */
export function writeClaudeMcpFile(
  home: string,
  selected: Readonly<Record<string, NativeMcpServer>>,
): { path: string; remove(): void } | undefined {
  if (!Object.keys(selected).length) return undefined;
  const path = join(home, ".claude", `.cwb-mcp-${randomUUID()}.json`);
  let fd: number | undefined;
  try {
    fd = openSync(path, "wx", 0o600);
    writeFileSync(fd, JSON.stringify({ mcpServers: claudeMcpConfiguration(selected) }), "utf8");
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    return { path, remove: () => rmSync(path, { force: true }) };
  } catch {
    if (fd !== undefined) closeSync(fd);
    try {
      rmSync(path, { force: true });
    } catch {
      /* Rollback only; no native process received this file. */
    }
    throw new EngineFailure("无法创建私有 MCP 运行配置，尚未提交模型回合。");
  }
}

export function claudeMcpConfiguration(
  selected: Readonly<Record<string, NativeMcpServer>>,
): Record<string, McpServerConfig> {
  return Object.fromEntries(
    Object.entries(selected).map(([name, server]) => {
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(name)) throw new EngineFailure("应用 MCP 标识无效。");
      return [
        name,
        server.transport === "stdio"
          ? { type: "stdio", command: server.command, args: [...server.args], env: { ...server.env } }
          : { type: "http", url: server.url, headers: { ...server.headers } },
      ];
    }),
  );
}

/** The prompt generator is held until this check completes; native initialization sends no model input. */
export async function assertClaudeMcpReady(
  handle: Query,
  selected: Readonly<Record<string, NativeMcpServer>>,
): Promise<void> {
  const expected = new Set(Object.keys(selected)),
    deadline = Date.now() + 15_000;
  while (true) {
    const result = await handle.mcpServerStatus(),
      seen = new Set<string>();
    let waiting = false;
    for (const item of result) {
      if (seen.has(item.name)) throw new EngineFailure("MCP 状态包含重复标识。");
      seen.add(item.name);
      if (!expected.has(item.name)) {
        if (item.status !== "disabled") throw new EngineFailure("发现未启用的 MCP 连接，尚未提交模型回合。");
      } else if (item.status === "pending") waiting = true;
      else if (item.status !== "connected" || item.error)
        throw new EngineFailure("已启用的 MCP 未连接或工具加载失败，尚未提交模型回合。");
    }
    if ([...expected].some((name) => !seen.has(name))) throw new EngineFailure("已启用的 MCP 未出现在原生连接列表中。");
    if (!waiting) return;
    if (Date.now() >= deadline) throw new EngineFailure("等待 MCP 连接超时，尚未提交模型回合。");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
