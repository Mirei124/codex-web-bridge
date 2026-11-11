import { createHash, randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { readMarkdown } from "../markdown-files.js";
import { parseNativeCodex, type ParsedImport } from "./parse.js";
import { parseNativeClaude, type ParsedClaudeImport } from "./parse-claude.js";
import { EngineConfigurationStore } from "./store.js";
import {
  EngineConfigurationError,
  type CodexConfiguration,
  type ConfigurationSummary,
  type ImportPreview,
} from "./types.js";
export interface NativeImportSource {
  readonly configPath: string;
  readonly authPath?: string;
}
interface Preview {
  engine: "codex" | "claude";
  source: NativeImportSource;
  fingerprint: string;
  expiresAt: number;
}
/** Explicit preview/confirm. Construction and ordinary reads never inspect native configuration. */
export class EngineConfigurationService {
  readonly store: EngineConfigurationStore;
  private readonly previews = new Map<string, Preview>();
  constructor(
    directory: string,
    private readonly environment: () => Readonly<Record<string, string | undefined>> = () => process.env,
    private readonly now = Date.now,
    private readonly beforeDelete: (id: string) => void = () => {},
  ) {
    this.store = new EngineConfigurationStore(directory);
  }
  list(): ConfigurationSummary[] {
    return this.store.list();
  }
  create(
    input: Omit<CodexConfiguration, "revision" | "engine">,
    engine: "codex" | "claude" = "codex",
  ): ConfigurationSummary {
    return this.store.save({ ...input, engine, revision: 1 } as Parameters<EngineConfigurationStore["save"]>[0]);
  }
  update(
    id: string,
    input: Omit<CodexConfiguration, "id" | "revision" | "engine" | "authentication" | "baseUrl"> & {
      baseUrl?: string;
      expectedRevision: number;
      authentication?: CodexConfiguration["authentication"];
    },
    engine: "codex" | "claude" = "codex",
  ): ConfigurationSummary {
    const current = this.store.list().find((value) => value.id === id);
    if (!current || current.engine !== engine) throw new EngineConfigurationError("配置不存在或引擎不匹配。", 404);
    if (current.revision !== input.expectedRevision)
      throw new EngineConfigurationError("配置已变化，请重新读取后保存。", 409);
    const old = this.store.resolve(id, current.revision);
    const { expectedRevision, ...fields } = input;
    return this.store.save(
      {
        ...fields,
        id,
        engine,
        revision: expectedRevision + 1,
        authentication: fields.authentication ?? old.authentication,
        baseUrl: fields.baseUrl ?? old.baseUrl,
      } as Parameters<EngineConfigurationStore["save"]>[0],
      expectedRevision,
    );
  }
  remove(id: string): void {
    this.beforeDelete(id);
    this.store.remove(id);
  }
  previewNativeImport(source: NativeImportSource, engine: "codex" | "claude" = "codex"): ImportPreview {
    for (const [id, preview] of this.previews) if (preview.expiresAt <= this.now()) this.previews.delete(id);
    if (this.previews.size >= 32) throw new EngineConfigurationError("待确认导入过多，请先处理或稍后重试。", 429);
    const read = this.read(source, engine),
      id = randomUUID();
    this.previews.set(id, {
      source: { ...source },
      engine,
      fingerprint: read.fingerprint,
      expiresAt: this.now() + 5 * 60_000,
    });
    return { id, ...read.parsed.preview };
  }
  confirmNativeImport(previewId: string, engine: "codex" | "claude" = "codex"): ConfigurationSummary {
    const previous = this.store.confirmed(previewId);
    if (previous) {
      if (previous.engine !== engine) throw new EngineConfigurationError("导入预览引擎不匹配。", 409);
      return previous;
    }
    const preview = this.previews.get(previewId);
    if (!preview || preview.engine !== engine || preview.expiresAt <= this.now())
      throw new EngineConfigurationError("导入预览已过期，请重新预览。", 409);
    const current = this.read(preview.source, engine);
    if (current.fingerprint !== preview.fingerprint)
      throw new EngineConfigurationError("原生配置或环境认证在预览后已变化，请重新预览。", 409);
    if (!current.parsed.value) throw new EngineConfigurationError("当前导入包含不支持或缺失的配置，不能确认。", 422);
    const summary = this.store.confirm(previewId, {
      ...current.parsed.value,
      id: randomUUID(),
      revision: 1,
      name: engine === "codex" ? "导入的 Codex 配置" : "导入的 Claude 配置",
    });
    this.previews.delete(previewId);
    return summary;
  }
  private read(
    source: NativeImportSource,
    engine: "codex" | "claude",
  ): { fingerprint: string; parsed: ParsedImport | ParsedClaudeImport } {
    if (!isAbsolute(source.configPath) || (source.authPath !== undefined && !isAbsolute(source.authPath)))
      throw new EngineConfigurationError("导入来源必须是明确选择的绝对文件路径。");
    if (engine === "claude" && source.authPath !== undefined)
      throw new EngineConfigurationError("Claude 首阶段仅导入显式 settings.json，不读取登录认证文件。", 400);
    let configText: string, authText: string | undefined;
    try {
      configText = readMarkdown(source.configPath).text;
      authText = source.authPath ? readMarkdown(source.authPath).text : undefined;
    } catch {
      throw new EngineConfigurationError("无法安全读取导入来源；请检查是否为有效的普通 UTF-8 文件。", 422);
    }
    const parsed =
      engine === "claude" ? parseNativeClaude(configText) : parseNativeCodex(configText, authText, this.environment());
    // Private fingerprint includes only the resolved credential, never every environment variable.
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([configText, authText, parsed.value?.authentication]))
      .digest("hex");
    return { fingerprint, parsed };
  }
}
