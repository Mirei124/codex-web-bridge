import { EngineConfigurationError, type ClaudeConfiguration, type ImportPreview } from "./types.js";
export interface ParsedClaudeImport {
  readonly preview: Omit<ImportPreview, "id">;
  readonly value?: Omit<ClaudeConfiguration, "id" | "revision" | "name">;
}
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const excludedModelEnvironment = [
  "ANTHROPIC_DEFAULT_FABLE_MODEL",
  "ANTHROPIC_DEFAULT_FABLE_MODEL_NAME",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL_NAME",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_OPUS_MODEL_NAME",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL_NAME",
  "CLAUDE_CODE_SUBAGENT_MODEL",
];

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
    "modelSettings",
  ];
  if (Object.keys(config).some((key) => omitted.includes(key)))
    exclusions.push("执行策略、Hooks、MCP、插件、指令与界面设置不会导入或执行。");
  if (Object.keys(config).some((key) => !["model", "env", ...omitted].includes(key)))
    issues.push("含尚未支持的顶层配置字段，未忽略后导入。");
  const env = config.env === undefined ? {} : config.env;
  if (!record(env)) issues.push("env 必须是明确的对象，未使用其他来源替代。");
  const values = record(env) ? env : {};
  if (config.modelSettings !== undefined) exclusions.push("每模型参数不会导入；执行仅使用预览中明确的模型与应用设置。");
  const excludedModelFields = excludedModelEnvironment.filter((name) => Object.hasOwn(values, name));
  if (excludedModelFields.length)
    exclusions.push(
      `模型别名与子 Agent 模型不会导入；应用仅使用预览模型。排除字段：${excludedModelFields.join("、")}。`,
    );
  if (values.ANTHROPIC_AUTH_TOKEN !== undefined && values.ANTHROPIC_API_KEY !== undefined)
    issues.push("API Key 与静态 Bearer 同时存在，未猜测认证优先级。");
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
          ...excludedModelEnvironment,
        ].includes(key),
    )
  )
    issues.push("env 含尚未支持的设置，不能静默忽略路由、认证或模型控制。");
  const environmentModel = Object.hasOwn(values, "ANTHROPIC_MODEL");
  if (environmentModel && config.model !== undefined && config.model !== values.ANTHROPIC_MODEL)
    exclusions.push("使用 env.ANTHROPIC_MODEL；顶层 model 不会导入。");
  const candidate = environmentModel ? values.ANTHROPIC_MODEL : config.model;
  const model =
    typeof candidate === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}(?:\[1m\])?$/.test(candidate)
      ? candidate
      : undefined;
  if (!model) issues.push("缺少有效的明确模型，导入不会猜测默认模型。");
  const kind = values.ANTHROPIC_AUTH_TOKEN !== undefined ? ("bearer" as const) : ("api-key" as const);
  const credential = kind === "bearer" ? values.ANTHROPIC_AUTH_TOKEN : values.ANTHROPIC_API_KEY;
  const key =
    typeof credential === "string" && credential.trim() && !/[\r\n\0]/.test(credential) && credential.length <= 16384
      ? credential
      : undefined;
  let authentication: ImportPreview["authentication"] = key ? kind : "missing";
  if (!key) issues.push("缺少有效的显式 API Key 或静态 Bearer，不会读取本机 OAuth/钥匙串凭据。");
  if (values.CLAUDE_CODE_OAUTH_TOKEN !== undefined) authentication = "unsupported";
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
  if (
    secrets.some(
      (secret) =>
        model?.includes(secret) ||
        (typeof baseUrl === "string" && baseUrl.includes(secret)) ||
        endpointOrigin?.toLowerCase().includes(secret.toLowerCase()),
    )
  ) {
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
      ? { value: { engine: "claude" as const, model, baseUrl, authentication: { kind, key } } }
      : {}),
  };
}
