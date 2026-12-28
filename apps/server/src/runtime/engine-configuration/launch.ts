import { lstatSync } from "node:fs";
import { join } from "node:path";
import { stringify } from "smol-toml";
import { ensurePrivateDirectory, readMarkdown, saveMarkdown } from "../markdown-files.js";
import type { CodexConfiguration, EngineConfiguration } from "./types.js";
import { EngineConfigurationError } from "./types.js";
export function agentNativeHome(root: string, agentId: string, create = true): string {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(agentId)) throw new EngineConfigurationError("Agent 标识无效。");
  const home = join(root, agentId);
  for (const directory of [root, home]) {
    if (create) ensurePrivateDirectory(directory);
    else {
      const info = lstatSync(directory);
      if (!info.isDirectory() || info.isSymbolicLink())
        throw new EngineConfigurationError("原生历史目录无效，不能核对。", 422);
    }
  }
  return home;
}
export function sanitizedEngineEnvironment(knownSecrets: readonly string[] = []): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(environment))
    if (
      /^(CODEX_(HOME|SQLITE_HOME|API_KEY|ACCESS_TOKEN|REFRESH_TOKEN|CONFIG|PROFILE)|OPENAI_(API_KEY|BASE_URL|IDENTITY_.*|TOKEN_EXCHANGE_.*)|CHATGPT_BASE_URL|CWB_CODEX_API_KEY)$/.test(
        name,
      ) ||
      /^(ANTHROPIC_|CLAUDE_|CWB_CLAUDE_|ENABLE_CLAUDEAI_)/.test(name) ||
      knownSecrets.some((secret) => environment[name] === secret)
    )
      delete environment[name];
  return environment;
}
export function ownedEnvironment(
  home: string,
  profile: CodexConfiguration,
  knownSecrets: readonly string[] = [],
): NodeJS.ProcessEnv {
  const environment = sanitizedEngineEnvironment([
    ...knownSecrets,
    ...(profile.authentication.kind === "api-key"
      ? [profile.authentication.key]
      : profile.authentication.kind === "chatgpt"
        ? [profile.authentication.accessToken]
        : []),
  ]);
  environment.CODEX_HOME = home;
  environment.HOME = home;
  if (profile.authentication.kind === "api-key") environment.CWB_CODEX_API_KEY = profile.authentication.key;
  return environment;
}
export function prepareOwnedHome(home: string, profile: CodexConfiguration): void {
  const document = {
    model: profile.model,
    model_provider: "custom",
    cli_auth_credentials_store: "ephemeral",
    check_for_update_on_startup: false,
    ...(profile.reasoningEffort ? { model_reasoning_effort: profile.reasoningEffort } : {}),
    model_providers: {
      custom: {
        name: "Application-managed",
        base_url: profile.baseUrl,
        wire_api: "responses",
        requires_openai_auth: profile.authentication.kind === "chatgpt",
        supports_websockets: false,
        ...(profile.authentication.kind === "api-key" ? { env_key: "CWB_CODEX_API_KEY" } : {}),
      },
    },
    shell_environment_policy: {
      exclude: ["CWB_CODEX_API_KEY"],
      ...(process.env.HOME ? { set: { HOME: process.env.HOME } } : {}),
    },
    skills: { bundled: { enabled: false } },
    features: { apps: false },
  };
  const path = join(home, "config.toml");
  let hash: string | null = null;
  try {
    hash = readMarkdown(path).hash;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  saveMarkdown(path, hash, stringify(document));
}
export function redact(text: string, profile: EngineConfiguration, additional: readonly string[] = []): string {
  const keys = [
    ...(profile.authentication.kind === "api-key" || profile.authentication.kind === "bearer"
      ? [profile.authentication.key]
      : profile.authentication.kind === "chatgpt"
        ? [profile.authentication.accessToken]
        : []),
    ...additional,
  ]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  return new SecretOutput(keys).push(text, true);
}
/** Buffer only potential secret prefixes so delta boundaries cannot expose a key. */
export class SecretOutput {
  private pending = "";
  private keys: readonly string[];
  constructor(key?: string | readonly string[]) {
    this.keys = [...new Set(typeof key === "string" ? [key] : (key ?? []))]
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
  }
  addKeys(values: readonly string[]) {
    const additional = values.filter((value) => value && !this.keys.includes(value));
    if (additional.length) this.keys = [...new Set([...this.keys, ...additional])].sort((a, b) => b.length - a.length);
  }
  push(text: string, final = false): string {
    this.pending += text;
    if (!this.keys.length) {
      const result = this.pending;
      this.pending = "";
      return result;
    }
    let result = "",
      position = 0;
    while (position < this.pending.length) {
      if (
        !final &&
        this.keys.some(
          (key) => key.length > this.pending.length - position && key.startsWith(this.pending.slice(position)),
        )
      )
        break;
      const key = this.keys.find((key) => this.pending.startsWith(key, position));
      if (key) {
        result += "[REDACTED]";
        position += key.length;
      } else result += this.pending[position++];
    }
    this.pending = this.pending.slice(position);
    return result;
  }
}

export function configurationSecrets(profile: EngineConfiguration): readonly string[] {
  return profile.authentication.kind === "chatgpt"
    ? [profile.authentication.accessToken]
    : profile.authentication.kind === "none"
      ? []
      : [profile.authentication.key];
}
