import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  maxPastedMcpLength,
  type NativeMcpSource,
  type NativeMcpImportPreview,
  type NativeMcpImportReceipt,
  type McpResourceSummary,
} from "@cwb/runtime-core";
import { PrivateResourceFile } from "./private-file.js";
import { McpResourceStore, mcpNameIdentity } from "./mcp-store.js";
import { readNativeResourceFile, nativeResourceId } from "./native-discovery.js";
import { parseNativeMcp } from "./native-mcp.js";
import {
  record,
  resourceId,
  ResourceError,
  summarizeMcp,
  validMcpDefinition,
  type McpDefinition,
} from "./mcp-definition.js";
interface Entry {
  ordinal: number;
  definition?: McpDefinition;
  reason?: "unsupported" | "invalid" | "missing-variable" | "disabled" | "name-conflict";
}
interface Preview {
  id: string;
  source: NativeMcpSource;
  path?: string;
  hash: string;
  createdAt: number;
  state: "preview" | "submitted" | "confirmed";
  entries: Entry[];
  resources?: McpResourceSummary[];
  skippedNameConflicts?: number;
}
interface Document {
  version: 1;
  previews: Preview[];
}
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const source = (value: unknown): value is NativeMcpSource =>
  value === "codex" || value === "claude" || value === "json";
function valid(value: unknown): value is Document {
  if (
    !record(value) ||
    value.version !== 1 ||
    Object.keys(value).length !== 2 ||
    !Array.isArray(value.previews) ||
    value.previews.length > 100
  )
    return false;
  return (
    new Set(value.previews.map((item: unknown) => record(item) && item.id)).size === value.previews.length &&
    value.previews.every((item: unknown) => {
      if (
        !record(item) ||
        Object.keys(item).some(
          (key) =>
            ![
              "id",
              "source",
              "path",
              "hash",
              "createdAt",
              "state",
              "entries",
              "resources",
              "skippedNameConflicts",
            ].includes(key),
        ) ||
        !resourceId(item.id) ||
        !source(item.source) ||
        (item.source === "json"
          ? item.path !== undefined
          : typeof item.path !== "string" || !item.path.startsWith("/") || item.path.length > 4096) ||
        typeof item.hash !== "string" ||
        !/^[a-f0-9]{64}$/.test(item.hash) ||
        !Number.isSafeInteger(item.createdAt) ||
        !["preview", "submitted", "confirmed"].includes(item.state as string) ||
        !Array.isArray(item.entries) ||
        item.entries.length > 200
      )
        return false;
      if (
        !item.entries.every(
          (entry: unknown) =>
            record(entry) &&
            Object.keys(entry).every((key) => ["ordinal", "definition", "reason"].includes(key)) &&
            Number.isSafeInteger(entry.ordinal) &&
            (entry.ordinal as number) >= 1 &&
            (entry.ordinal as number) <= 200 &&
            (entry.definition
              ? validMcpDefinition(entry.definition) && entry.reason === undefined
              : ["unsupported", "invalid", "missing-variable", "disabled", "name-conflict"].includes(
                  entry.reason as string,
                )),
        )
      )
        return false;
      if (item.state === "confirmed")
        return (
          item.entries.length === 0 &&
          (item.skippedNameConflicts === undefined ||
            (Number.isSafeInteger(item.skippedNameConflicts) &&
              (item.skippedNameConflicts as number) >= 1 &&
              (item.skippedNameConflicts as number) <= 200)) &&
          Array.isArray(item.resources) &&
          item.resources.length <= 200 &&
          item.resources.every(validSummary)
        );
      return item.resources === undefined && item.skippedNameConflicts === undefined;
    })
  );
}
function validSummary(value: unknown): value is McpResourceSummary {
  if (
    !record(value) ||
    !resourceId(value.id) ||
    value.revision !== 1 ||
    value.kind !== "mcp" ||
    typeof value.name !== "string" ||
    value.name.length > 200 ||
    (value.description !== undefined && (typeof value.description !== "string" || value.description.length > 1024)) ||
    !["stdio", "http"].includes(value.transport as string) ||
    !Array.isArray(value.environmentKeys) ||
    !Array.isArray(value.headerNames) ||
    Object.keys(value).some(
      (key) =>
        ![
          "id",
          "revision",
          "kind",
          "name",
          "description",
          "transport",
          "endpointOrigin",
          "environmentKeys",
          "headerNames",
        ].includes(key),
    )
  )
    return false;
  if (
    ![value.environmentKeys, value.headerNames].every(
      (list) => list.length <= 100 && list.every((item: unknown) => typeof item === "string" && item.length <= 200),
    )
  )
    return false;
  if (value.transport === "stdio") return value.endpointOrigin === undefined;
  try {
    return (
      typeof value.endpointOrigin === "string" &&
      value.endpointOrigin === new URL(value.endpointOrigin).origin &&
      ["http:", "https:"].includes(new URL(value.endpointOrigin).protocol)
    );
  } catch {
    return false;
  }
}
/** Private preview authority. A started confirmation is never executed a second time. */
export class NativeMcpImports {
  private readonly file: PrivateResourceFile<Document>;
  constructor(
    directory: string,
    private readonly store: McpResourceStore,
    private readonly environment: () => Readonly<NodeJS.ProcessEnv> = () => process.env,
    private readonly clock = Date.now,
  ) {
    this.file = new PrivateResourceFile(directory, "native-mcp-imports.json", valid);
  }
  private load() {
    return this.file.load(() => ({ version: 1, previews: [] }));
  }
  records(): import("@cwb/runtime-core").NativeMcpImportRecord[] {
    return this.load()
      .document.previews.filter((item) => item.state !== "preview")
      .map((item) => ({
        id: item.id,
        source: item.source,
        state: item.state === "confirmed" ? "confirmed" : "pending",
        createdAt: new Date(item.createdAt).toISOString(),
      }));
  }
  preview(input: unknown): NativeMcpImportPreview {
    if (!record(input) || !source(input.source)) throw new ResourceError("MCP 导入来源无效。");
    const kind = input.source;
    let text: string, path: string | undefined;
    if (kind === "json") {
      if (
        Object.keys(input).some((key) => !["source", "json"].includes(key)) ||
        typeof input.json !== "string" ||
        !input.json.trim() ||
        Buffer.byteLength(input.json) > maxPastedMcpLength
      )
        throw new ResourceError("MCP 粘贴 JSON 无效或超过大小限制。");
      text = input.json;
    } else {
      if (Object.keys(input).some((key) => !["source", "path"].includes(key)) || typeof input.path !== "string")
        throw new ResourceError("MCP 导入文件无效。");
      path = input.path;
      try {
        text = readNativeResourceFile(path);
      } catch {
        throw new ResourceError("MCP 来源无法安全读取，请检查文件与权限。", 422);
      }
    }
    const id = randomUUID();
    const names = new Set(this.store.list().map((item) => mcpNameIdentity(item.name)));
    const entries: Entry[] = parseNativeMcp(
      text,
      kind,
      (key) => nativeResourceId(kind === "json" ? "claude" : kind, id, key),
      this.environment(),
    ).map(({ ordinal, value, reason }) => {
      if (!value) return { ordinal, reason };
      const name = mcpNameIdentity(value.name);
      if (names.has(name)) return { ordinal, reason: "name-conflict" };
      names.add(name);
      return { ordinal, definition: value };
    });
    const loaded = this.load(),
      now = this.clock();
    // Only unused previews expire; submitted/confirmed intent identities remain available for read-only verification.
    const previews = loaded.document.previews.filter(
      (item) => item.state !== "preview" || now - item.createdAt < 30 * 60_000,
    );
    if (previews.length >= 100) throw new ResourceError("原生 MCP 导入记录达到当前容量上限。", 413);
    const item: Preview = {
      id,
      source: input.source,
      ...(path === undefined ? {} : { path }),
      hash: digest(text),
      createdAt: now,
      state: "preview",
      entries,
    };
    this.file.save({ version: 1, previews: [...previews, item] }, loaded.hash);
    return {
      id,
      source: item.source,
      items: entries.map((entry) =>
        entry.definition
          ? { ordinal: entry.ordinal, supported: true, resource: summarizeMcp(entry.definition) }
          : { ordinal: entry.ordinal, supported: false, reason: entry.reason! },
      ),
    };
  }
  receipt(previewId: string): NativeMcpImportReceipt {
    if (!resourceId(previewId)) throw new ResourceError("MCP 预览身份无效。");
    const item = this.load().document.previews.find((item) => item.id === previewId);
    if (!item || item.state === "preview") return { state: "not_found", previewId };
    if (item.state === "submitted") return { state: "pending", previewId, source: item.source };
    const available = new Set(this.store.list().map((resource) => resource.id));
    return {
      state: "confirmed",
      previewId,
      source: item.source,
      resources: structuredClone(item.resources!),
      ...(item.skippedNameConflicts ? { skippedNameConflicts: item.skippedNameConflicts } : {}),
      unavailableResourceIds: item
        .resources!.filter((resource) => !available.has(resource.id))
        .map((resource) => resource.id),
    };
  }
  confirm(previewId: string): NativeMcpImportReceipt {
    if (!resourceId(previewId)) throw new ResourceError("MCP 预览身份无效。");
    const loaded = this.load(),
      item = loaded.document.previews.find((item) => item.id === previewId);
    if (!item) throw new ResourceError("MCP 预览不存在，请重新预览。", 404);
    if (item.state !== "preview") throw new ResourceError("此确认已开始或已完成，只能读取原回执，不能重复提交。", 409);
    if (this.clock() - item.createdAt >= 30 * 60_000) throw new ResourceError("MCP 预览已过期，请重新预览。", 409);
    try {
      if (item.path !== undefined && digest(readNativeResourceFile(item.path)) !== item.hash) throw Error();
    } catch {
      throw new ResourceError("MCP 来源已变化或无法核对，请重新预览；未开始登记。", 409);
    }
    const supported = item.entries.flatMap((entry) => (entry.definition ? [entry.definition] : []));
    if (!supported.length) throw new ResourceError("此预览没有可支持的 MCP 定义，未开始登记。", 422);
    for (const definition of supported)
      if (this.store.hasIdentity(definition.id)) throw new ResourceError("导入资源身份已被使用，未覆盖既有资源。", 409);
    item.state = "submitted";
    this.file.save(loaded.document, loaded.hash);
    // Once the submitted marker is durable, any write failure remains pending; no automatic replay.
    try {
      const resources = this.store.saveImport(supported);
      const count =
        supported.length - resources.length + item.entries.filter((entry) => entry.reason === "name-conflict").length;
      const skipped = count ? { skippedNameConflicts: count } : {};

      const latest = this.load(),
        current = latest.document.previews.find((value) => value.id === previewId);
      if (!current || current.state !== "submitted" || !isDeepStrictEqual(current.entries, item.entries)) throw Error();
      current.state = "confirmed";
      current.resources = resources;
      Object.assign(current, skipped);
      current.entries = [];
      this.file.save(latest.document, latest.hash);
      return { state: "confirmed", previewId, source: item.source, resources, unavailableResourceIds: [], ...skipped };
    } catch {
      throw new ResourceError("MCP 导入结果尚未确认，请只读核对原回执，不要重复确认。", 503);
    }
  }
}
