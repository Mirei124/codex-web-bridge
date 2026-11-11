import { mkdir, readFile, writeFile, chmod, lstat } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { resolveClaudeExecutable } from "@cwb/claude-runtime";
import { resolveCodexExecutable } from "@cwb/codex-runtime";
import { RuntimeService } from "./service.js";
import { buildRuntimeApi } from "./api.js";
import { acquireRuntimeLock } from "./instance-lock.js";

function notifyParent(message: { type: string; address?: string }): void {
  if (process.connected)
    process.send?.(message, () => {
      /* Parent disconnect cleanup is handled separately. */
    });
}

async function main() {
  const args = process.argv.slice(2);
  const values = new Map<string, string>();
  const allowed = new Set(["--data-dir", "--token-file", "--codex", "--claude", "--port"]);
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index],
      value = args[index + 1];
    if (!allowed.has(key) || !value || values.has(key))
      throw new Error(
        "Usage: runtime --data-dir PATH --token-file PATH [--codex ABSOLUTE_PATH] [--claude ABSOLUTE_PATH] [--port PORT]",
      );
    values.set(key, value);
  }
  if (!values.has("--data-dir") || !values.has("--token-file"))
    throw new Error("--data-dir and --token-file are required; no existing product configuration is modified");
  const dataDir = resolve(values.get("--data-dir")!);
  const tokenFile = resolve(values.get("--token-file")!);
  const port = Number(values.get("--port") ?? "0");
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid port");
  const codexOption = values.get("--codex");
  if (codexOption && !isAbsolute(codexOption)) throw new Error("--codex must be an absolute executable path");
  const claudeOption = values.get("--claude");
  if (claudeOption && !isAbsolute(claudeOption)) throw new Error("--claude must be an absolute executable path");
  // Explicit paths are strict; optional discovery must not disable an unrelated installed engine.
  const executable = codexOption
    ? await resolveCodexExecutable(codexOption)
    : await resolveCodexExecutable().catch(() => undefined);
  const claudeExecutable = claudeOption
    ? await resolveClaudeExecutable(claudeOption)
    : await resolveClaudeExecutable().catch(() => undefined);
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  await mkdir(dirname(tokenFile), { recursive: true, mode: 0o700 });
  let token: string;
  try {
    const info = await lstat(tokenFile);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error("Token path must be a regular file");
    if ((info.mode & 0o077) !== 0) throw new Error("Existing token file must have owner-only permissions");
    token = (await readFile(tokenFile, "utf8")).trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    token = randomBytes(32).toString("base64url");
    await writeFile(tokenFile, token + "\n", { flag: "wx", mode: 0o600 });
  }
  if (token.length < 32) throw new Error("Token file does not contain a valid local secret");
  await chmod(tokenFile, 0o600);
  const releaseLock = await acquireRuntimeLock(dataDir);
  let store: RuntimeStorage;
  try {
    store = new RuntimeStorage(resolve(dataDir, "runtime.sqlite"));
  } catch (error) {
    await releaseLock();
    throw error;
  }
  let service: RuntimeService;
  let app: ReturnType<typeof buildRuntimeApi>;
  try {
    service = new RuntimeService({
      store,
      executable,
      claudeExecutable,
      agentDataDirectory: resolve(dataDir, "agents"),
      knowledgeDirectory: resolve(dataDir, "knowledge"),
    });
    app = buildRuntimeApi({ service, token });
  } catch (error) {
    store.close();
    await releaseLock();
    throw error;
  }
  try {
    const address = await app.listen({ host: "127.0.0.1", port });
    service.cron.start();
    console.info(`Runtime listening at ${address}; local token file: ${tokenFile}`);
    notifyParent({ type: "cwb.runtime.ready", address });
  } catch (error) {
    // Cron may have dispatched only after listen succeeded; confirm owned shutdown
    // before releasing durable state or its single-owner lock.
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await releaseLock();
    throw error;
  }
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    try {
      await service.stopOwnedExecutions();
      await app.close();
      store.close();
      await releaseLock();
      if (process.connected) process.disconnect();
    } catch {
      stopping = false;
      notifyParent({ type: "cwb.runtime.shutdownFailed" });
      console.error(
        "Shutdown could not confirm all owned executions stopped; service remains available for inspection",
      );
    }
  };
  process.on("disconnect", () => {
    void stop();
  });
  if (process.send && !process.connected) void stop();
  process.on("message", (message) => {
    if ((message as { type?: string })?.type === "cwb.runtime.shutdown") void stop();
  });
  process.on("SIGINT", () => {
    void stop();
  });
  process.on("SIGTERM", () => {
    void stop();
  });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Runtime startup failed");
  process.exitCode = 1;
  if (process.connected) process.disconnect();
});
