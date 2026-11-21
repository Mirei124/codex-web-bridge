import type { EngineImportReceipt } from "@cwb/runtime-core";
import { chatgptEndpoint } from "./chatgpt-auth.js";
import { chmodSync, closeSync, constants, fsyncSync, lstatSync, openSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import { ensurePrivateDirectory, readMarkdown, saveMarkdown } from "../markdown-files.js";
import { EngineConfigurationError, summarize, type EngineConfiguration, type ConfigurationSummary } from "./types.js";
interface Document {
  version: 1;
  configurations: EngineConfiguration[];
  receipts: Record<string, { id: string; revision: number }>;
  invalidated?: Record<string, true>;
  deletedIds?: string[];
  deletedEngines?: Record<string, "codex" | "claude">;
}
const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
function validConfiguration(value: unknown): value is EngineConfiguration {
  if (
    !object(value) ||
    !uuid(value.id) ||
    !Number.isSafeInteger(value.revision) ||
    (value.revision as number) < 1 ||
    !["codex", "claude"].includes(value.engine as string) ||
    typeof value.name !== "string" ||
    !value.name.trim() ||
    value.name.length > 200 ||
    typeof value.model !== "string" ||
    !(
      value.engine === "claude"
        ? /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}(?:\[1m\])?$/
        : /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/
    ).test(value.model) ||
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
  if (
    value.engine === "claude" &&
    (value.reasoningEffort !== undefined ||
      !["api-key", "bearer"].includes(value.authentication.kind as string) ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}(?:\[1m\])?$/.test(value.model))
  )
    return false;
  const auth = value.authentication;
  if (auth.kind === "none") {
    if (Object.keys(auth).some((key) => key !== "kind")) return false;
  } else if (auth.kind === "api-key" || (auth.kind === "bearer" && value.engine === "claude")) {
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
  } else if (auth.kind === "chatgpt") {
    if (
      value.engine !== "codex" ||
      value.baseUrl !== chatgptEndpoint ||
      Object.keys(auth).some((key) => !["kind", "accessToken", "accountId", "expiresAt", "planType"].includes(key)) ||
      typeof auth.accessToken !== "string" ||
      auth.accessToken.length > 32768 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(auth.accessToken) ||
      typeof auth.accountId !== "string" ||
      !/^[A-Za-z0-9_-]{1,200}$/.test(auth.accountId) ||
      !Number.isSafeInteger(auth.expiresAt) ||
      (auth.expiresAt as number) <= 0 ||
      (auth.planType !== undefined &&
        (typeof auth.planType !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(auth.planType))) ||
      [value.name, value.model, value.baseUrl].some((field) => (field as string).includes(auth.accessToken as string))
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
    Object.keys(value).some(
      (key) => !["version", "configurations", "receipts", "deletedIds", "deletedEngines", "invalidated"].includes(key),
    ) ||
    !value.configurations.every(validConfiguration)
  )
    return false;
  if (value.deletedIds !== undefined && (!Array.isArray(value.deletedIds) || !value.deletedIds.every(uuid)))
    return false;
  if (
    value.deletedEngines !== undefined &&
    (!object(value.deletedEngines) ||
      Object.entries(value.deletedEngines).some(
        ([id, engine]) =>
          !uuid(id) ||
          !["codex", "claude"].includes(engine as string) ||
          !(value.deletedIds as string[] | undefined)?.includes(id),
      ))
  )
    return false;
  if (value.configurations.some((item) => (value.deletedIds as string[] | undefined)?.includes(item.id))) return false;
  const engines = new Map<string, string>();
  for (const config of value.configurations) {
    if (engines.has(config.id) && engines.get(config.id) !== config.engine) return false;
    engines.set(config.id, config.engine);
  }
  const identities = new Set(value.configurations.map((item) => `${item.id}:${item.revision}`));
  if (identities.size !== value.configurations.length) return false;
  if (
    value.invalidated !== undefined &&
    (!object(value.invalidated) ||
      Object.entries(value.invalidated).some(([key, flag]) => flag !== true || !identities.has(key)))
  )
    return false;
  return Object.entries(value.receipts).every(
    ([id, receipt]) =>
      uuid(id) &&
      object(receipt) &&
      Object.keys(receipt).every((key) => ["id", "revision"].includes(key)) &&
      uuid(receipt.id) &&
      Number.isSafeInteger(receipt.revision) &&
      (receipt.revision as number) >= 1 &&
      (identities.has(`${receipt.id}:${receipt.revision}`) ||
        (Array.isArray(value.deletedIds) && value.deletedIds.includes(receipt.id))),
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
  /** Server-only values for removing inherited credentials; never expose through a public DTO. */
  secretValues(): readonly string[] {
    return [
      ...new Set(
        this.load().document.configurations.flatMap((value) =>
          value.authentication.kind === "api-key" || value.authentication.kind === "bearer"
            ? [value.authentication.key]
            : value.authentication.kind === "chatgpt"
              ? [value.authentication.accessToken]
              : [],
        ),
      ),
    ];
  }
  list(): ConfigurationSummary[] {
    const latest = new Map<string, EngineConfiguration>();
    for (const value of this.load().document.configurations)
      if (!latest.has(value.id) || latest.get(value.id)!.revision < value.revision) latest.set(value.id, value);
    return [...latest.values()].map((value) => this.summary(value));
  }
  private summary(value: EngineConfiguration): ConfigurationSummary {
    return {
      ...summarize(value),
      ...(value.authentication.kind === "chatgpt"
        ? {
            expiresAt: value.authentication.expiresAt,
            needsReimport: this.invalidated(value.id, value.revision) || value.authentication.expiresAt <= Date.now(),
          }
        : {}),
    };
  }
  invalidatedToken(accessToken: string): boolean {
    const { document } = this.load();
    return document.configurations.some(
      (value) =>
        value.authentication.kind === "chatgpt" &&
        value.authentication.accessToken === accessToken &&
        document.invalidated?.[`${value.id}:${value.revision}`],
    );
  }
  invalidated(id: string, revision: number) {
    const { document } = this.load();
    const value = document.configurations.find((item) => item.id === id && item.revision === revision);
    return (
      document.invalidated?.[`${id}:${revision}`] === true ||
      (value?.authentication.kind === "chatgpt" && this.invalidatedToken(value.authentication.accessToken))
    );
  }
  invalidate(id: string, revision: number) {
    const { document, hash } = this.load(),
      value = document.configurations.find((item) => item.id === id && item.revision === revision);
    if (!value || value.authentication.kind !== "chatgpt")
      throw new EngineConfigurationError("ChatGPT配置版本不存在。", 404);
    const accessToken = value.authentication.accessToken,
      invalidated = { ...document.invalidated };
    for (const profile of document.configurations)
      if (profile.authentication.kind === "chatgpt" && profile.authentication.accessToken === accessToken)
        invalidated[`${profile.id}:${profile.revision}`] = true;
    if (isDeepStrictEqual(invalidated, document.invalidated)) return;
    this.persist({ ...document, invalidated }, hash);
  }
  private inheritedInvalidated(document: Document, value: EngineConfiguration) {
    return value.authentication.kind === "chatgpt" && this.invalidatedToken(value.authentication.accessToken)
      ? { ...document.invalidated, [`${value.id}:${value.revision}`]: true as const }
      : document.invalidated;
  }
  /** Server-only secret resolution; never return this value from API, snapshot or observer. */
  resolve(id: string, revision: number): EngineConfiguration {
    const value = this.load().document.configurations.find((item) => item.id === id && item.revision === revision);
    if (!value) throw new EngineConfigurationError("配置版本不存在。", 404);
    return value;
  }
  engine(id: string): EngineConfiguration["engine"] | undefined {
    const { document } = this.load();
    return document.configurations.find((value) => value.id === id)?.engine ?? document.deletedEngines?.[id];
  }
  importReceipt(previewId: string, engine: "codex" | "claude", configurationId?: string): EngineImportReceipt {
    if (
      !uuid(previewId) ||
      !["codex", "claude"].includes(engine) ||
      (configurationId !== undefined && (!uuid(configurationId) || engine !== "codex"))
    )
      throw new EngineConfigurationError("导入回执身份无效。", 400);
    const { document } = this.load(),
      receipt = Object.hasOwn(document.receipts, previewId) ? document.receipts[previewId] : undefined;
    const base = { previewId, engine, ...(configurationId === undefined ? {} : { configurationId }) };
    if (!receipt) return { ...base, state: "not_found" };
    if (configurationId !== undefined && receipt.id !== configurationId)
      throw new EngineConfigurationError("导入回执不属于此配置。", 409);
    const value = document.configurations.find((item) => item.id === receipt.id && item.revision === receipt.revision);
    const actualEngine = value?.engine ?? document.deletedEngines?.[receipt.id];
    if (!actualEngine) throw new EngineConfigurationError("配置确认记录不完整，需要检查。", 422);
    if (actualEngine !== engine) throw new EngineConfigurationError("导入回执引擎不匹配。", 409);
    if (document.deletedIds?.includes(receipt.id)) return { ...base, state: "deleted", reference: { ...receipt } };
    if (!value) throw new EngineConfigurationError("配置确认记录不完整，需要检查。", 422);
    return { ...base, state: "confirmed", reference: { ...receipt }, configuration: this.summary(value) };
  }
  confirmed(previewId: string): ConfigurationSummary | undefined {
    const { document } = this.load(),
      receipt = Object.hasOwn(document.receipts, previewId) ? document.receipts[previewId] : undefined;
    if (!receipt) return undefined;
    const value = document.configurations.find((item) => item.id === receipt.id && item.revision === receipt.revision);
    if (!value && document.deletedIds?.includes(receipt.id))
      throw new EngineConfigurationError("该导入配置已删除，不会重复导入。", 410);
    if (!value) throw new EngineConfigurationError("配置确认记录不完整，需要检查。", 422);
    return this.summary(value);
  }
  confirm(previewId: string, value: EngineConfiguration, expectedRevision?: number): ConfigurationSummary {
    if (!uuid(previewId) || !validConfiguration(value))
      throw new EngineConfigurationError("应用配置格式无效，未保存。");
    const previous = this.confirmed(previewId);
    if (previous) return previous;
    const { document, hash } = this.load();
    if (document.deletedIds?.includes(value.id)) throw new EngineConfigurationError("配置 ID 已删除，不能复用。", 410);
    if (document.configurations.some((item) => item.id === value.id && item.revision === value.revision))
      throw new EngineConfigurationError("配置版本已存在。", 409);
    const latest = document.configurations
      .filter((item) => item.id === value.id)
      .sort((a, b) => b.revision - a.revision)[0];
    if (
      expectedRevision !== undefined &&
      (!latest ||
        latest.engine !== value.engine ||
        latest.revision !== expectedRevision ||
        value.revision !== expectedRevision + 1)
    )
      throw new EngineConfigurationError("配置已变化，请重新预览登录信息。", 409);
    if (expectedRevision === undefined && (latest || value.revision !== 1))
      throw new EngineConfigurationError("导入配置身份已存在。", 409);
    const updated: Document = {
      version: 1,
      invalidated: this.inheritedInvalidated(document, value),
      configurations: [...document.configurations, value],
      receipts: { ...document.receipts, [previewId]: { id: value.id, revision: value.revision } },
      deletedIds: document.deletedIds,
      deletedEngines: document.deletedEngines,
    };
    this.persist(updated, hash);
    return this.summary(value);
  }
  save(value: EngineConfiguration, expectedRevision?: number): ConfigurationSummary {
    if (!validConfiguration(value)) throw new EngineConfigurationError("应用配置格式无效，未保存。");
    const { document, hash } = this.load();
    if (document.deletedIds?.includes(value.id)) throw new EngineConfigurationError("配置 ID 已删除，不能复用。", 410);
    const versions = document.configurations.filter((item) => item.id === value.id),
      previous = versions.sort((a, b) => b.revision - a.revision)[0];
    if (previous && previous.engine !== value.engine) throw new EngineConfigurationError("配置的引擎不能更改。", 409);
    if (expectedRevision === undefined && previous) {
      if (isDeepStrictEqual(previous, value)) return this.summary(previous);
      throw new EngineConfigurationError("配置 ID 已存在且内容不同。", 409);
    }
    if (
      expectedRevision !== undefined &&
      (!previous || previous.revision !== expectedRevision || value.revision !== expectedRevision + 1)
    )
      throw new EngineConfigurationError("配置已变化，请重新读取后保存。", 409);
    if (expectedRevision === undefined && value.revision !== 1)
      throw new EngineConfigurationError("新配置版本必须为 1。");
    this.persist(
      {
        ...document,
        invalidated: this.inheritedInvalidated(document, value),
        configurations: [...document.configurations, value],
      },
      hash,
    );
    return this.summary(value);
  }
  remove(id: string): void {
    const { document, hash } = this.load();
    if (document.deletedIds?.includes(id)) return;
    if (!document.configurations.some((value) => value.id === id))
      throw new EngineConfigurationError("配置不存在。", 404);
    this.persist(
      {
        ...document,
        configurations: document.configurations.filter((value) => value.id !== id),
        deletedIds: [...(document.deletedIds ?? []), id],
        invalidated: Object.fromEntries(
          Object.entries(document.invalidated ?? {}).filter(([key]) => !key.startsWith(id + ":")),
        ),
        deletedEngines: {
          ...document.deletedEngines,
          [id]: document.configurations.find((value) => value.id === id)!.engine,
        },
      },
      hash,
    );
  }
  private persist(document: Document, hash: string | null): void {
    saveMarkdown(this.path, hash, JSON.stringify(document), () => this.checkDirectory());
    chmodSync(this.path, 0o600);
    if (process.platform !== "win32") {
      const fd = openSync(this.directory, constants.O_RDONLY | constants.O_DIRECTORY);
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    }
  }
}
