import { EngineConfigurationError } from "./types.js";
export const chatgptEndpoint = "https://chatgpt.com/backend-api/codex";
export const reimportChatgptMessage =
  "ChatGPT 登录已失效，请在原生 Codex 中重新登录，再显式选择并重新导入新的 auth.json；应用不会自动登录或刷新。";
export interface ChatgptAuthentication {
  readonly kind: "chatgpt";
  readonly accessToken: string;
  readonly accountId: string;
  readonly expiresAt: number;
  readonly planType?: string;
}
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const coordinate = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(value);
function claims(token: unknown) {
  if (
    typeof token !== "string" ||
    token.length > 32768 ||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
  )
    throw new EngineConfigurationError("ChatGPT 登录令牌格式无效，未导入。", 422);
  try {
    const value: unknown = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString("utf8"));
    if (!record(value)) throw new Error();
    return value;
  } catch {
    throw new EngineConfigurationError("ChatGPT 登录令牌声明无效，未导入。", 422);
  }
}
/** Decode only required metadata. The app-server accepts external tokens; only the upstream service validates authentication. */
export function readChatgptAuthentication(text: string, now = Date.now()): ChatgptAuthentication {
  let auth: unknown;
  try {
    auth = JSON.parse(text);
  } catch {
    throw new EngineConfigurationError("原生认证文件格式无效，未导入。", 422);
  }
  if (
    !record(auth) ||
    !record(auth.tokens) ||
    (auth.auth_mode !== undefined && auth.auth_mode !== "chatgpt") ||
    (auth.OPENAI_API_KEY !== undefined && auth.OPENAI_API_KEY !== null)
  )
    throw new EngineConfigurationError("请选择原生Codex ChatGPT登录的auth.json，不接受混合认证。", 422);
  if (
    Object.keys(auth).some((key) => !["auth_mode", "OPENAI_API_KEY", "tokens", "last_refresh"].includes(key)) ||
    Object.keys(auth.tokens).some(
      (key) =>
        !["access_token", "id_token", "refresh_token", "account_id", "oauth_provenance", "login_owner_id"].includes(
          key,
        ),
    )
  )
    throw new EngineConfigurationError("登录认证文件包含未支持字段，未忽略认证信息。", 422);
  // Native refresh authority and login-generation metadata are not external-access credentials.
  // Validate the known official shape, then deliberately omit both: this app never refreshes tokens.
  const provenance = auth.tokens.oauth_provenance;
  if (
    (provenance !== undefined &&
      provenance !== null &&
      (!record(provenance) ||
        Object.keys(provenance).some((key) => !["issuer", "client_id"].includes(key)) ||
        provenance.issuer !== "https://auth.openai.com" ||
        !coordinate(provenance.client_id))) ||
    (auth.tokens.login_owner_id !== undefined &&
      auth.tokens.login_owner_id !== null &&
      !coordinate(auth.tokens.login_owner_id))
  )
    throw new EngineConfigurationError("登录认证来源或登录标识格式不受支持，未导入。", 422);
  const access = claims(auth.tokens.access_token),
    identity = auth.tokens.id_token === undefined ? {} : claims(auth.tokens.id_token);
  const metadata = record(access["https://api.openai.com/auth"]) ? access["https://api.openai.com/auth"] : {},
    idMetadata = record(identity["https://api.openai.com/auth"]) ? identity["https://api.openai.com/auth"] : {};
  const accountId = auth.tokens.account_id ?? metadata.chatgpt_account_id ?? idMetadata.chatgpt_account_id;
  if (
    !coordinate(accountId) ||
    [metadata.chatgpt_account_id, idMetadata.chatgpt_account_id].some(
      (value) => value !== undefined && value !== accountId,
    ) ||
    !Number.isSafeInteger(access.exp) ||
    (access.exp as number) <= 0
  )
    throw new EngineConfigurationError("ChatGPT登录缺少一致的账号或有效期信息，未导入。", 422);
  const expiresAt = (access.exp as number) * 1000;
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now)
    throw new EngineConfigurationError(reimportChatgptMessage, 422);
  const planType = metadata.chatgpt_plan_type ?? idMetadata.chatgpt_plan_type;
  if (planType !== undefined && !coordinate(planType))
    throw new EngineConfigurationError("ChatGPT登录计划信息格式无效，未导入。", 422);
  return {
    kind: "chatgpt",
    accessToken: auth.tokens.access_token as string,
    accountId,
    expiresAt,
    ...(planType !== undefined ? { planType } : {}),
  };
}
/** Never echo an arbitrary TOML key: a key itself can contain a credential. */
export function safeFieldNames(keys: readonly string[]): string {
  return (
    keys
      .slice(0, 12)
      .map((key) => (/^[A-Za-z_][A-Za-z0-9_]{0,47}$/.test(key) ? key : "[不可安全显示字段]"))
      .join("、") + (keys.length > 12 ? " 等" : "")
  );
}
