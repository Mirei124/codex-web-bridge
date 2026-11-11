import { EngineConfigurationError, type ClaudeConfiguration, type ImportPreview } from "./types.js";
export interface ParsedClaudeImport {
  readonly preview: Omit<ImportPreview, "id">;
  readonly value?: Omit<ClaudeConfiguration, "id" | "revision" | "name">;
}
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
/** Read-only settings.json import; neither helpers nor native credential storage are executed/read. */
export function parseNativeClaude(text: string): ParsedClaudeImport {
  let config: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(text);
    if (!record(value)) throw new Error();
    config = value;
  } catch {
    throw new EngineConfigurationError("原生 Claude JSON 无效；可能含凭据，未回显错误原文。");
  }
  const issues: string[] = [],
    exclusions: string[] = [];
  const omitted = [
    "permissions",
    "hooks",
    "mcpServers",
    "enabledPlugins",
    "additionalDirectories",
    "outputStyle",
    "autoMemoryEnabled",
    "disableAllHooks",
    "sandbox",
    "theme",
    "language",
    "includeCoAuthoredBy",
    "statusLine",
    "plansDirectory",
    "spinnerTipsEnabled",
    "cleanupPeriodDays",
  ];
  if (Object.keys(config).some((key) => omitted.includes(key)))
    exclusions.push("执行策略、Hooks、MCP、插件、指令与界面设置不会导入或执行。");
  if (Object.keys(config).some((key) => !["model", "env", ...omitted].includes(key)))
    issues.push("含尚未支持的顶层配置字段，未忽略后导入。");
  const env = config.env === undefined ? {} : config.env;
  if (!record(env)) issues.push("env 必须是明确的对象，未使用其他来源替代。");
  const values = record(env) ? env : {};
  if (values.ANTHROPIC_AUTH_TOKEN !== undefined)
    issues.push("静态 ANTHROPIC_AUTH_TOKEN Bearer 认证暂不支持；它与 OAuth 不同。");
  if (values.CLAUDE_CODE_OAUTH_TOKEN !== undefined) issues.push("OAuth 登录认证暂不支持，未读取本机登录态。");
  if (
    Object.keys(values).some(
      (key) =>
        ![
          "ANTHROPIC_API_KEY",
          "ANTHROPIC_BASE_URL",
          "ANTHROPIC_MODEL",
          "ANTHROPIC_AUTH_TOKEN",
          "CLAUDE_CODE_OAUTH_TOKEN",
        ].includes(key),
    )
  )
    issues.push("env 含尚未支持的设置，不能静默忽略路由、认证或模型控制。");
  if (config.model !== undefined && values.ANTHROPIC_MODEL !== undefined && config.model !== values.ANTHROPIC_MODEL)
    issues.push("顶层与环境模型设置不同，未猜测优先级。");
  const candidate = values.ANTHROPIC_MODEL ?? config.model;
  const model =
    typeof candidate === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(candidate) ? candidate : undefined;
  if (!model) issues.push("缺少有效的明确模型，导入不会猜测默认模型。");
  const key =
    typeof values.ANTHROPIC_API_KEY === "string" &&
    values.ANTHROPIC_API_KEY.trim() &&
    !/[\r\n\0]/.test(values.ANTHROPIC_API_KEY) &&
    values.ANTHROPIC_API_KEY.length <= 16384
      ? values.ANTHROPIC_API_KEY
      : undefined;
  let authentication: ImportPreview["authentication"] = key ? "api-key" : "missing";
  if (!key) issues.push("缺少有效的显式 API Key，不会读取或替代为本机 OAuth/钥匙串凭据。");
  if (values.ANTHROPIC_AUTH_TOKEN !== undefined || values.CLAUDE_CODE_OAUTH_TOKEN !== undefined)
    authentication = "unsupported";
  const baseUrl = values.ANTHROPIC_BASE_URL === undefined ? "https://api.anthropic.com" : values.ANTHROPIC_BASE_URL;
  let endpointOrigin: string | undefined;
  try {
    if (typeof baseUrl !== "string") throw new Error();
    const url = new URL(baseUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
      throw new Error();
    endpointOrigin = url.origin;
  } catch {
    issues.push("接口地址无效或含凭据/查询参数，未回显地址。");
  }
  const secrets = [values.ANTHROPIC_API_KEY, values.ANTHROPIC_AUTH_TOKEN, values.CLAUDE_CODE_OAUTH_TOKEN].filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
  if (secrets.some((secret) => model?.includes(secret) || (typeof baseUrl === "string" && baseUrl.includes(secret)))) {
    issues.push("模型或地址包含认证值，未回显对应字段。");
    endpointOrigin = undefined;
  }
  const preview = {
    supported: issues.length === 0,
    model: secrets.some((secret) => model?.includes(secret)) ? undefined : model,
    endpointOrigin,
    authentication,
    issues,
    exclusions,
  };
  return {
    preview,
    ...(preview.supported && model && typeof baseUrl === "string" && key
      ? { value: { engine: "claude" as const, model, baseUrl, authentication: { kind: "api-key" as const, key } } }
      : {}),
  };
}
