import {
  chatgptEndpoint,
  readChatgptAuthentication,
  safeFieldNames,
  type ChatgptAuthentication,
} from "./chatgpt-auth.js";
import { parse } from "smol-toml";
import type { CodexConfiguration, ImportPreview } from "./types.js";
import { EngineConfigurationError } from "./types.js";
type RecordValue = Record<string, unknown>;
const record = (value: unknown): value is RecordValue => !!value && typeof value === "object" && !Array.isArray(value);
export interface ParsedImport {
  readonly preview: Omit<ImportPreview, "id">;
  readonly value?: Omit<CodexConfiguration, "id" | "revision" | "name">;
}
/** Parser failures intentionally never expose source lines or provider field values. */
export function parseNativeCodex(
  configText: string,
  authText: string | undefined,
  environment: Readonly<Record<string, string | undefined>>,
): ParsedImport {
  let config: RecordValue,
    auth: RecordValue = {};
  try {
    config = parse(configText, { unsafeKeyBehaviour: "throw" });
  } catch {
    throw new EngineConfigurationError("原生 TOML 无效，未导入；错误原文可能包含凭据，未予显示。");
  }
  if (authText !== undefined) {
    try {
      const value: unknown = JSON.parse(authText);
      if (!record(value)) throw new Error();
      auth = value;
    } catch {
      throw new EngineConfigurationError("原生认证文件格式无效，未导入。");
    }
  }
  const issues: string[] = [],
    exclusions: string[] = [];
  const relevant = new Set([
    "model",
    "model_provider",
    "model_providers",
    "model_reasoning_effort",
    "cli_auth_credentials_store",
  ]);
  const excluded = new Set([
    "model_context_window",
    "model_auto_compact_token_limit",
    "tui",
    "status_line",
    "analytics",
    "feedback",
    "windows",
    "shell_environment_policy",
    "sandbox_mode",
    "sandbox_workspace_write",
    "approval_policy",
    "permissions",
    "default_permissions",
    "projects",
    "features",
    "mcp_servers",
    "mcp_oauth_credentials_store",
    "hooks",
    "notify",
    "instructions",
    "developer_instructions",
    "personality",
    "skills",
    "plugins",
    "agents",
    "history",
    "telemetry",
    "otel",
    "check_for_update_on_startup",
    "hide_agent_reasoning",
    "approvals_reviewer",
    "service_tier",
    "notice",
    "desktop",
    "marketplaces",
  ]);
  if (Object.keys(config).some((key) => excluded.has(key)))
    exclusions.push(
      `已排除非连接配置字段：${safeFieldNames(Object.keys(config).filter((key) => excluded.has(key)))}；不会执行或启用其中内容。`,
    );
  if (config.profile !== undefined) issues.push("当前选中了原生 profile，首阶段尚不支持其合并语义。");
  if (config.profiles !== undefined) exclusions.push("未导入未选中的原生 profiles；首阶段仅识别当前顶层配置。");
  if (
    Object.keys(config).some(
      (key) => !relevant.has(key) && !excluded.has(key) && !["profile", "profiles"].includes(key),
    )
  )
    issues.push(
      `存在未支持的顶层字段：${safeFieldNames(Object.keys(config).filter((key) => !relevant.has(key) && !excluded.has(key) && !["profile", "profiles"].includes(key)))}；不能忽略后导入。`,
    );
  if (
    config.cli_auth_credentials_store !== undefined &&
    (typeof config.cli_auth_credentials_store !== "string" ||
      !["file", "auto", "keyring", "ephemeral"].includes(config.cli_auth_credentials_store))
  )
    issues.push("原生认证存储设置格式不受支持。");
  if (config.model_providers !== undefined && !record(config.model_providers))
    issues.push("供应商定义表格式无效，未采用默认路由替代。");
  const providerId = config.model_provider ?? "openai";
  if (typeof providerId !== "string" || !providerId || providerId.length > 100) issues.push("原生供应商标识无效。");
  const providers = record(config.model_providers) ? config.model_providers : {};
  if (Object.keys(providers).length > (providers[String(providerId)] ? 1 : 0))
    exclusions.push("仅导入当前选中的供应商，其他供应商定义不导入。");
  const candidate = providers[String(providerId)];
  if (providerId === "openai" && candidate !== undefined)
    issues.push("首阶段不支持内置 OpenAI 供应商覆盖，未将其当作自定义路由。");
  let provider: RecordValue = {};
  if (candidate !== undefined && !record(candidate)) issues.push("当前供应商定义格式无效。");
  else if (record(candidate)) provider = candidate;
  else if (providerId !== "openai") issues.push("未找到当前供应商定义；首阶段不支持其他内置供应商。");
  const fields = new Set([
    "name",
    "base_url",
    "wire_api",
    "env_key",
    "env_key_instructions",
    "experimental_bearer_token",
    "requires_openai_auth",
    "supports_websockets",
  ]);
  if (Object.keys(provider).some((key) => !fields.has(key)))
    issues.push("当前供应商含首阶段不支持的字段，未忽略或执行其内容。");
  if (provider.wire_api !== undefined && provider.wire_api !== "responses")
    issues.push("首阶段仅支持 Responses 协议。");
  if (provider.supports_websockets !== undefined && provider.supports_websockets !== false)
    issues.push("首阶段不支持启用 WebSocket 的供应商配置。");
  if (provider.requires_openai_auth !== undefined && typeof provider.requires_openai_auth !== "boolean")
    issues.push("供应商认证设置格式无效。");
  if (provider.base_url !== undefined && typeof provider.base_url !== "string")
    issues.push("供应商地址类型无效，未使用默认地址替代。");
  if (provider.name !== undefined && typeof provider.name !== "string") issues.push("供应商名称格式无效。");
  if (provider.env_key_instructions !== undefined && typeof provider.env_key_instructions !== "string")
    issues.push("环境认证说明格式无效。");
  if (
    provider.requires_openai_auth === true &&
    (provider.env_key !== undefined || provider.experimental_bearer_token !== undefined)
  )
    issues.push("同时配置登录认证与独立密钥，首阶段拒绝未经验证的认证优先级。");
  const model =
    typeof config.model === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(config.model)
      ? config.model
      : undefined;
  if (!model) issues.push("缺少有效的顶层模型名称。");
  let baseUrl: string | undefined, endpointOrigin: string | undefined;
  try {
    const url = new URL(
      typeof provider.base_url === "string"
        ? provider.base_url
        : providerId === "openai"
          ? "https://api.openai.com/v1"
          : "",
    );
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
      throw new Error();
    baseUrl = url.href.replace(/\/$/, "");
    endpointOrigin = url.origin;
  } catch {
    issues.push("供应商地址无效或含认证/查询信息；未回显地址。");
  }
  let chatgpt: ChatgptAuthentication | undefined;
  let key: string | undefined,
    authentication: ImportPreview["authentication"] = "none";
  const officialAuth = providerId === "openai" || provider.requires_openai_auth === true;
  if (provider.env_key !== undefined) {
    if (typeof provider.env_key !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,100}$/.test(provider.env_key))
      issues.push("环境密钥变量格式不受支持。");
    else key = environment[provider.env_key];
    authentication = key?.trim() ? "api-key" : "missing";
  } else if (provider.experimental_bearer_token !== undefined) {
    if (typeof provider.experimental_bearer_token !== "string" || !provider.experimental_bearer_token.trim())
      issues.push("内联认证密钥格式无效。");
    else key = provider.experimental_bearer_token;
    authentication = key ? "api-key" : "missing";
  } else if (officialAuth) {
    if (config.cli_auth_credentials_store === "keyring" || config.cli_auth_credentials_store === "ephemeral")
      authentication = "unsupported";
    else if (auth.tokens !== undefined && (auth.auth_mode === undefined || auth.auth_mode === "chatgpt")) {
      try {
        chatgpt = readChatgptAuthentication(authText!);
        authentication = "chatgpt";
        if (providerId !== "openai" || provider.base_url !== undefined) {
          issues.push("ChatGPT登录仅支持官方内置路由，不能发送到自定义地址。");
        } else {
          baseUrl = chatgptEndpoint;
          endpointOrigin = new URL(chatgptEndpoint).origin;
        }
        exclusions.push("仅导入当前access token及必要账号/到期信息；不保存id_token、refresh_token或执行自动刷新。");
      } catch (error) {
        issues.push(error instanceof EngineConfigurationError ? error.message : "ChatGPT登录信息不可用。");
        authentication = "unsupported";
      }
    } else if (
      auth.tokens !== undefined ||
      (auth.auth_mode !== undefined &&
        (typeof auth.auth_mode !== "string" || !["apikey", "api_key"].includes(auth.auth_mode)))
    )
      authentication = "unsupported";
    else if (typeof auth.OPENAI_API_KEY === "string" && auth.OPENAI_API_KEY.trim()) {
      key = auth.OPENAI_API_KEY;
      authentication = "api-key";
    } else if (auth.tokens !== undefined || auth.auth_mode === "chatgpt") authentication = "unsupported";
    else authentication = "missing";
  }
  if (key && (key.length > 16_384 || /[\r\n\0]/.test(key))) {
    authentication = "unsupported";
  }
  if (authentication === "missing") issues.push("所需认证密钥缺失，不能将该配置标为可执行。");
  if (authentication === "unsupported")
    issues.push("当前认证来源或格式不受支持；支持API Key或有效的ChatGPT登录文件，尚不支持Keyring等来源。");
  const tokens = record(auth.tokens) ? auth.tokens : {};
  const headers = record(provider.http_headers) ? Object.values(provider.http_headers) : [];
  const envHeaders = record(provider.env_http_headers)
    ? Object.values(provider.env_http_headers)
        .filter((item): item is string => typeof item === "string")
        .map((name) => environment[name])
    : [];
  const secrets = [
    key,
    auth.OPENAI_API_KEY,
    tokens.access_token,
    tokens.refresh_token,
    tokens.id_token,
    provider.experimental_bearer_token,
    ...headers,
    ...envHeaders,
  ].filter((item): item is string => typeof item === "string" && item.length > 0);
  if (
    secrets.some(
      (secret) =>
        model?.includes(secret) ||
        baseUrl?.includes(secret) ||
        endpointOrigin?.toLowerCase().includes(secret.toLowerCase()) ||
        (typeof provider.base_url === "string" && provider.base_url.includes(secret)),
    )
  ) {
    issues.push("模型或地址包含认证信息，未回显对应字段。");
    endpointOrigin = undefined;
  }
  const effort = config.model_reasoning_effort;
  if (
    effort !== undefined &&
    (typeof effort !== "string" || !["none", "minimal", "low", "medium", "high", "xhigh"].includes(effort))
  )
    issues.push("推理档位格式不受支持。");
  const safeModel = secrets.some((secret) => model?.includes(secret)) ? undefined : model;
  const preview = {
    supported: issues.length === 0,
    model: safeModel,
    endpointOrigin,
    authentication:
      provider.env_key === undefined && provider.experimental_bearer_token !== undefined && authentication === "api-key"
        ? ("bearer" as const)
        : authentication,
    issues: issues.map((issue) => secrets.reduce((text, secret) => text.replaceAll(secret, "[已隐藏字段]"), issue)),
    exclusions,
  };
  return {
    preview,
    ...(preview.supported && model && baseUrl
      ? {
          value: {
            engine: "codex" as const,
            model,
            baseUrl,
            ...(typeof effort === "string" ? { reasoningEffort: effort } : {}),
            authentication: chatgpt ?? (key ? { kind: "api-key" as const, key } : { kind: "none" as const }),
          },
        }
      : {}),
  };
}
