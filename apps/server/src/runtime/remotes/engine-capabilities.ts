import { randomUUID } from "node:crypto";
import { sourceKind, type EngineSourceKind } from "../engine-configuration/sources.js";
import { enginePreviewReply } from "./engine-replies.js";
import { record, uuid, RemoteError } from "./types.js";
import { isNativeMcpImportPreview, type NativeMcpSource } from "@cwb/runtime-core";
interface Context {
  hostId: string;
  instanceId: string;
  generation: string;
}
interface Source extends Context {
  kind: EngineSourceKind;
  path: string;
  expiresAt: number;
}
interface Preview extends Context {
  engine: "codex" | "claude";
  configurationId?: string;
  expectedRevision?: number;
  expiresAt: number;
}
const bad = (): never => {
  throw new RemoteError("原生来源授权无效、过期或属于其他设备，请重新选择。", 409);
};
export class RemoteEngineCapabilities {
  private sources = new Map<string, Source>();
  private previews = new Map<string, Preview>();
  private mcpPreviews = new Map<string, Context & { source: NativeMcpSource; expiresAt: number }>();
  constructor(private readonly now: () => number) {}
  clear(hostId: string, generation: string) {
    for (const [id, value] of this.mcpPreviews)
      if (value.hostId === hostId && value.generation === generation) this.mcpPreviews.delete(id);
    for (const [id, v] of this.sources) if (v.hostId === hostId && v.generation === generation) this.sources.delete(id);
    for (const [id, v] of this.previews)
      if (v.hostId === hostId && v.generation === generation) this.previews.delete(id);
  }
  mcpPreview(value: unknown, ctx: Context, source: NativeMcpSource) {
    if (!isNativeMcpImportPreview(value) || value.source !== source)
      throw new RemoteError("远端 MCP 预览回执无效。", 502);
    for (const [id, old] of this.mcpPreviews) if (old.expiresAt <= this.now()) this.mcpPreviews.delete(id);
    if (this.mcpPreviews.size >= 100) throw new RemoteError("待确认 MCP 预览过多。", 429);
    this.mcpPreviews.set(this.previewKey(ctx, value.id), { ...ctx, source, expiresAt: this.now() + 5 * 60_000 });
    return structuredClone(value);
  }
  authorizeMcp(previewId: unknown, ctx: Context, source: NativeMcpSource) {
    if (!uuid(previewId)) bad();
    const value = this.mcpPreviews.get(this.previewKey(ctx, previewId as string));
    if (!value || value.generation !== ctx.generation || value.source !== source || value.expiresAt <= this.now())
      bad();
  }
  private previewKey(ctx: Context, id: string) {
    return `${ctx.hostId}:${ctx.instanceId}:${id}`;
  }
  select(value: unknown, ctx: Context, kind: EngineSourceKind) {
    sourceKind(kind);
    const selected = record(value) ? value : bad();
    if (
      selected.kind !== kind ||
      typeof selected.path !== "string" ||
      !selected.path.startsWith("/") ||
      selected.path.length > 4096
    )
      bad();
    for (const [id, v] of this.sources) if (v.expiresAt <= this.now()) this.sources.delete(id);
    if (this.sources.size >= 200) throw new RemoteError("待选来源过多，请稍后重试。", 429);
    const selectionId = randomUUID(),
      expiresAt = this.now() + 600000;
    this.sources.set(selectionId, { ...ctx, kind, path: selected.path as string, expiresAt });
    return {
      selectionId,
      hostId: ctx.hostId,
      instanceId: ctx.instanceId,
      kind,
      path: selected.path as string,
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }
  source(id: unknown, kind: EngineSourceKind, ctx: Context) {
    if (!uuid(id)) bad();
    const v = this.sources.get(id as string);
    if (
      !v ||
      v.kind !== kind ||
      v.hostId !== ctx.hostId ||
      v.instanceId !== ctx.instanceId ||
      v.generation !== ctx.generation ||
      v.expiresAt <= this.now()
    )
      bad();
    return v!.path;
  }
  preview(
    value: unknown,
    ctx: Context,
    engine: "codex" | "claude",
    configurationId?: string,
    expectedRevision?: number,
  ) {
    const preview = enginePreviewReply(value);
    for (const [id, v] of this.previews) if (v.expiresAt <= this.now()) this.previews.delete(id);
    if (this.previews.size >= 100) throw new RemoteError("待确认预览过多，请稍后重试。", 429);
    this.previews.set(this.previewKey(ctx, preview.id), {
      ...ctx,
      engine,
      configurationId,
      expectedRevision,
      expiresAt: this.now() + 300000,
    });
    return preview;
  }
  authorize(previewId: unknown, ctx: Context, engine: "codex" | "claude", configurationId?: string) {
    if (!uuid(previewId)) bad();
    const v = this.previews.get(this.previewKey(ctx, previewId as string));
    if (
      !v ||
      v.generation !== ctx.generation ||
      v.engine !== engine ||
      v.configurationId !== configurationId ||
      v.expiresAt <= this.now()
    )
      throw new RemoteError("请在当前连接预览正确引擎与目标的来源后再确认。", 409);
  }
}
