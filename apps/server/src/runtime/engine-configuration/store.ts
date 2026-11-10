import { chmodSync, closeSync, constants, fsyncSync, lstatSync, openSync } from "node:fs";
import { join } from "node:path";
import { ensurePrivateDirectory, readMarkdown, saveMarkdown } from "../markdown-files.js";
import { EngineConfigurationError, summarize, type CodexConfiguration, type ConfigurationSummary } from "./types.js";
interface Document {
  version: 1;
  configurations: CodexConfiguration[];
  receipts: Record<string, { id: string; revision: number }>;
}
const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
function validConfiguration(value: unknown): value is CodexConfiguration {
  if (
    !object(value) ||
    !uuid(value.id) ||
    !Number.isSafeInteger(value.revision) ||
    (value.revision as number) < 1 ||
    value.engine !== "codex" ||
    typeof value.name !== "string" ||
    !value.name.trim() ||
    value.name.length > 200 ||
    typeof value.model !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(value.model) ||
    typeof value.baseUrl !== "string" ||
    !object(value.authentication)
  )
    return false;
  const fields = ["id", "revision", "engine", "name", "model", "baseUrl", "reasoningEffort", "authentication"];
  if (Object.keys(value).some((key) => !fields.includes(key))) return false;
  if (
    value.reasoningEffort !== undefined &&
    (typeof value.reasoningEffort !== "string" ||
      !["none", "minimal", "low", "medium", "high", "xhigh"].includes(value.reasoningEffort))
  )
    return false;
  const auth = value.authentication;
  if (auth.kind === "none") {
    if (Object.keys(auth).some((key) => key !== "kind")) return false;
  } else if (auth.kind === "api-key") {
    if (
      Object.keys(auth).some((key) => !["kind", "key"].includes(key)) ||
      typeof auth.key !== "string" ||
      !auth.key.trim() ||
      auth.key.length > 16_384 ||
      /[\r\n\0]/.test(auth.key) ||
      value.name.includes(auth.key) ||
      value.model.includes(auth.key) ||
      value.baseUrl.includes(auth.key)
    )
      return false;
  } else return false;
  try {
    const url = new URL(value.baseUrl);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}
function validDocument(value: unknown): value is Document {
  if (
    !object(value) ||
    value.version !== 1 ||
    !Array.isArray(value.configurations) ||
    !object(value.receipts) ||
    Object.keys(value).some((key) => !["version", "configurations", "receipts"].includes(key)) ||
    !value.configurations.every(validConfiguration)
  )
    return false;
  const identities = new Set(value.configurations.map((item) => `${item.id}:${item.revision}`));
  if (identities.size !== value.configurations.length) return false;
  return Object.entries(value.receipts).every(
    ([id, receipt]) =>
      uuid(id) &&
      object(receipt) &&
      Object.keys(receipt).every((key) => ["id", "revision"].includes(key)) &&
      uuid(receipt.id) &&
      Number.isSafeInteger(receipt.revision) &&
      identities.has(`${receipt.id}:${receipt.revision}`),
  );
}
/** File authority, private atomic replacement; no credential is copied into SQLite/events. */
export class EngineConfigurationStore {
  private readonly path: string;
  constructor(readonly directory: string) {
    this.path = join(directory, "codex-configurations.json");
    this.checkDirectory();
  }
  private checkDirectory(): void {
    ensurePrivateDirectory(this.directory);
    if (process.platform !== "win32" && lstatSync(this.directory).mode & 0o077)
      throw new EngineConfigurationError("应用配置目录权限过宽，需要修复后重试。", 422);
  }
  private load(): { document: Document; hash: string | null } {
    this.checkDirectory();
    try {
      const info = lstatSync(this.path);
      if (!info.isFile() || info.isSymbolicLink() || (process.platform !== "win32" && info.mode & 0o077))
        throw new Error();
      const file = readMarkdown(this.path),
        value: unknown = JSON.parse(file.text);
      if (!validDocument(value)) throw new Error();
      return { document: value, hash: file.hash };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        return { document: { version: 1, configurations: [], receipts: {} }, hash: null };
      throw new EngineConfigurationError("应用引擎配置无法安全读取，请检查文件与权限。", 422);
    }
  }
  list(): ConfigurationSummary[] {
    const latest = new Map<string, CodexConfiguration>();
    for (const value of this.load().document.configurations)
      if (!latest.has(value.id) || latest.get(value.id)!.revision < value.revision) latest.set(value.id, value);
    return [...latest.values()].map(summarize);
  }
  /** Server-only secret resolution; never return this value from API, snapshot or observer. */
  resolve(id: string, revision: number): CodexConfiguration {
    const value = this.load().document.configurations.find((item) => item.id === id && item.revision === revision);
    if (!value) throw new EngineConfigurationError("配置版本不存在。", 404);
    return value;
  }
  confirmed(previewId: string): ConfigurationSummary | undefined {
    const { document } = this.load(),
      receipt = Object.hasOwn(document.receipts, previewId) ? document.receipts[previewId] : undefined;
    if (!receipt) return undefined;
    const value = document.configurations.find((item) => item.id === receipt.id && item.revision === receipt.revision);
    if (!value) throw new EngineConfigurationError("配置确认记录不完整，需要检查。", 422);
    return summarize(value);
  }
  confirm(previewId: string, value: CodexConfiguration): ConfigurationSummary {
    if (!uuid(previewId) || !validConfiguration(value))
      throw new EngineConfigurationError("应用配置格式无效，未保存。");
    const previous = this.confirmed(previewId);
    if (previous) return previous;
    const { document, hash } = this.load();
    if (document.configurations.some((item) => item.id === value.id && item.revision === value.revision))
      throw new EngineConfigurationError("配置版本已存在。", 409);
    const updated: Document = {
      version: 1,
      configurations: [...document.configurations, value],
      receipts: { ...document.receipts, [previewId]: { id: value.id, revision: value.revision } },
    };
    saveMarkdown(this.path, hash, JSON.stringify(updated), () => this.checkDirectory());
    chmodSync(this.path, 0o600);
    if (process.platform !== "win32") {
      const fd = openSync(this.directory, constants.O_RDONLY | constants.O_DIRECTORY);
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    }
    return summarize(value);
  }
}
