import type { RuntimeStorage } from "@cwb/storage/runtime";
import type { AgentResourceSelection, NativeMcpServer, ResourceVersion } from "@cwb/runtime-core";
import { McpResourceStore } from "./mcp-store.js";
import {
  mcpSecretValues,
  record,
  resolveMcpCommandSync,
  resourceId,
  ResourceError,
  type McpDefinition,
} from "./mcp-definition.js";

export class ResourceService {
  readonly store: McpResourceStore;
  constructor(
    directory: string,
    private readonly runtime: RuntimeStorage,
    private readonly assertWritable: () => void,
    private readonly write: <T>(operation: () => T) => T,
  ) {
    this.store = new McpResourceStore(directory);
  }
  create(body: unknown) {
    this.assertWritable();
    if (!record(body)) throw new ResourceError("资源请求格式无效。");
    if (
      Object.keys(body).some(
        (key) => !["id", "name", "transport", "command", "args", "env", "url", "headers"].includes(key),
      )
    )
      throw new ResourceError("资源请求包含当前不支持的字段。");
    this.checkUrl(body.url);
    return this.store.save({
      ...body,
      kind: "mcp",
      revision: 1,
      ...(body.transport === "stdio"
        ? { args: body.args ?? [], env: body.env ?? {} }
        : { headers: body.headers ?? {} }),
    } as McpDefinition);
  }
  edit(id: string, body: unknown) {
    this.assertWritable();
    if (!record(body) || !Number.isSafeInteger(body.expectedRevision) || (body.expectedRevision as number) < 1)
      throw new ResourceError("资源版本无效。");
    if (
      Object.keys(body).some(
        (key) => !["expectedRevision", "name", "command", "args", "env", "url", "headers"].includes(key),
      )
    )
      throw new ResourceError("资源更新包含当前不支持的字段。");
    this.checkUrl(body.url);
    const previous = this.store.resolve(id, body.expectedRevision as number),
      { expectedRevision, ...changes } = body;
    const merge = (before: Record<string, string>, update: unknown) => {
      if (update === undefined) return before;
      if (!record(update)) throw new ResourceError("私密字段更新格式无效。");
      const result = { ...before };
      for (const [key, value] of Object.entries(update)) {
        if (value === null) delete result[key];
        else if (typeof value === "string")
          Object.defineProperty(result, key, { value, enumerable: true, writable: true, configurable: true });
        else throw new ResourceError("私密字段值必须是文本或 null。");
      }
      return result;
    };
    const value = {
      ...previous,
      ...changes,
      revision: (expectedRevision as number) + 1,
      ...(previous.transport === "stdio"
        ? { env: merge(previous.env, body.env) }
        : { headers: merge(previous.headers, body.headers) }),
    };
    return this.store.save(value as McpDefinition, expectedRevision as number);
  }
  remove(id: string): void {
    this.assertWritable();
    this.store.remove(id, () => {
      if (
        this.runtime.resourceBound(id) ||
        this.runtime
          .executions()
          .some(
            (e) => e.resources?.some((r) => r.id === id) && !["completed", "failed", "cancelled"].includes(e.status),
          )
      )
        throw new ResourceError("资源仍被 Agent 或未完成执行引用，不能删除。", 409);
    });
  }
  selection(agentId: string): AgentResourceSelection {
    if (!this.runtime.agents().some((agent) => agent.id === agentId)) throw new ResourceError("Agent 不存在。", 404);
    return this.runtime.agentResources(agentId);
  }
  select(agentId: string, expectedRevision: number, ids: readonly string[]) {
    this.assertWritable();
    const previous = this.selection(agentId);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== previous.revision)
      throw new ResourceError("Agent 资源清单已变化，请重新读取后保存。", 409);
    if (!Array.isArray(ids) || ids.length > 100 || !ids.every(resourceId) || new Set(ids).size !== ids.length)
      throw new ResourceError("Agent 资源清单格式无效。");
    const known = new Set(this.store.list().map((item) => item.id));
    if (ids.some((id) => !known.has(id))) throw new ResourceError("选中的资源不存在。", 404);
    if (!this.write(() => this.runtime.saveAgentResources(agentId, expectedRevision, ids)))
      throw new ResourceError("Agent 资源清单已变化，请重新读取后保存。", 409);
    return this.selection(agentId);
  }
  freeze(agentId: string, existing?: readonly ResourceVersion[]): readonly ResourceVersion[] {
    if (existing !== undefined) {
      for (const ref of existing) this.store.resolve(ref.id, ref.revision);
      return existing;
    }
    const ids = this.selection(agentId).resourceIds;
    if (!ids.length) return [];
    const latest = new Map(this.store.list().map((item) => [item.id, item]));
    return ids.map((id) => {
      const item = latest.get(id);
      if (!item) throw new ResourceError("Agent 已启用的资源不存在，未启动原生执行。", 422);
      return { id, revision: item.revision };
    });
  }
  native(refs: readonly ResourceVersion[]): Record<string, NativeMcpServer> {
    return Object.fromEntries(
      refs.map((ref) => {
        const item = this.store.resolve(ref.id, ref.revision);
        return [
          "r_" + item.id.replaceAll("-", ""),
          item.transport === "stdio"
            ? {
                transport: "stdio",
                command: resolveMcpCommandSync(item.command, process.env.PATH ?? ""),
                args: item.args,
                env: item.env,
              }
            : { transport: "http", url: item.url, headers: item.headers },
        ];
      }),
    );
  }
  secrets(refs?: readonly ResourceVersion[]): string[] {
    const values = refs
      ? refs.map((ref) => this.store.resolve(ref.id, ref.revision))
      : this.store.list().map((ref) => this.store.resolve(ref.id, ref.revision));
    return [...new Set(values.flatMap(mcpSecretValues))];
  }
  private checkUrl(url: unknown) {
    if (typeof url !== "string") return;
    try {
      if (new URL(url).search) throw new ResourceError("当前 MCP HTTP 地址暂不支持查询参数，请改用私密请求头认证。");
    } catch (error) {
      if (error instanceof ResourceError) throw error;
    }
  }
}
