import { mkdirSync, lstatSync, chmodSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { EngineFailure, type NativeMcpServer, type NativeSkill } from "@cwb/runtime-core";
export interface ClaudeLaunchOptions {
  /** Stable per-Agent application-owned home, independent of provider/model. */
  readonly homeDirectory: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly model: string;
  readonly baseUrl: string;
  /** Native direct API-key or static Bearer authentication; tools may inherit the key under the 2026-11-11 decision. */
  readonly authentication: { readonly kind: "api-key" | "bearer"; readonly key: string };
  readonly mcpServers?: Readonly<Record<string, NativeMcpServer>>;
  readonly skills?: readonly NativeSkill[];
}
export function claudeEnvironment(launch: ClaudeLaunchOptions): NodeJS.ProcessEnv {
  if (!isAbsolute(launch.homeDirectory)) throw new EngineFailure("Claude requires an absolute application-owned home");
  if (
    !launch.authentication ||
    !["api-key", "bearer"].includes(launch.authentication.kind) ||
    !launch.authentication.key.trim()
  )
    throw new EngineFailure(
      "Claude API-key or static Bearer authentication is required; OAuth and no-auth are not verified",
    );
  if (
    typeof launch.model !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}(?:\[1m\])?$/.test(launch.model) ||
    launch.model.includes(launch.authentication.key)
  )
    throw new EngineFailure("Invalid Claude model");
  let url: URL;
  try {
    url = new URL(launch.baseUrl);
  } catch {
    throw new EngineFailure("Invalid Claude endpoint");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    launch.baseUrl.includes(launch.authentication.key)
  )
    throw new EngineFailure("Claude endpoint must not contain credentials or query parameters");
  for (const directory of [launch.homeDirectory, join(launch.homeDirectory, ".claude")]) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stat = lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new EngineFailure("Invalid Claude application directory");
    chmodSync(directory, 0o700);
  }
  const environment: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(launch.environment))
    if (
      !/^(ANTHROPIC_|CLAUDE_|CWB_CLAUDE_|CWB_CODEX_|CODEX_|OPENAI_|CHATGPT_BASE_URL|ENABLE_CLAUDEAI_)/.test(key) &&
      !["NODE_OPTIONS", "NODE_PATH", "BUN_OPTIONS"].includes(key) &&
      value !== launch.authentication.key
    )
      environment[key] = value;
  return {
    ...environment,
    HOME: launch.homeDirectory,
    CLAUDE_CONFIG_DIR: join(launch.homeDirectory, ".claude"),
    ANTHROPIC_BASE_URL: url.href.replace(/\/$/, ""),
    [launch.authentication.kind === "bearer" ? "ANTHROPIC_AUTH_TOKEN" : "ANTHROPIC_API_KEY"]: launch.authentication.key,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    DISABLE_AUTOUPDATER: "1",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  };
}
export const redactClaude = (text: string, launch: ClaudeLaunchOptions): string => {
  const key = launch.authentication?.key;
  return typeof key === "string" && key.length ? text.split(key).join("[REDACTED]") : text;
};
