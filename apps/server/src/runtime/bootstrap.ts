import { startLocalBrowserProvider } from "./browser/local-provider.js";
import { mkdir, readFile, writeFile, chmod, lstat, rename, rm } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { canonicalServerOrigin } from "@cwb/runtime-core";
import type { BrowserHostPort } from "@cwb/runtime-core";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { defaultServerConnectionPaths, readServerToken } from "@cwb/server-connection";
import { resolveClaudeExecutable } from "@cwb/claude-runtime";
import { resolveCodexExecutable } from "@cwb/codex-runtime";
import { RuntimeService } from "./service.js";
import { buildRuntimeApi } from "./api.js";
import { acquireRuntimeLock } from "./instance-lock.js";
import type { Socket } from "node:net";
import { startLocalDashboardListener } from "./dashboard-local.js";

export interface RuntimeOptions {
  role?: "primary" | "worker";
  dataDir: string;
  tokenFile: string;
  connectionDescriptor?: string;
  port: number;
  bind?: string;
  publicOrigin?: string;
  executable?: string;
  claudeExecutable?: string;
  explicitPrograms?: import("@cwb/runtime-core").EngineProgram[];
}
/** Validate every explicit option before creating files or inspecting an existing service. */
export async function runtimeOptions(
  args: readonly string[],
  absolute = false,
  mode?: "managed" | "foreground",
): Promise<RuntimeOptions> {
  const values = new Map<string, string>();
  const allowed = new Set(["--data-dir", "--token-file", "--codex", "--claude", "--port", "--bind", "--public-origin"]);
  if (mode === "managed") allowed.add("--role");
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index],
      value = args[index + 1];
    if (!allowed.has(key) || !value || values.has(key))
      throw new Error(
        "Expected --data-dir PATH --token-file PATH [--codex ABSOLUTE_PATH] [--claude ABSOLUTE_PATH] [--port PORT]",
      );
    values.set(key, value);
  }
  const role = mode === "managed" ? (values.get("--role") ?? "worker") : undefined;
  if (role !== undefined && role !== "primary" && role !== "worker")
    throw new Error("--role must be primary or worker");
  const defaults =
    mode === "foreground" && !values.has("--data-dir") && !values.has("--token-file")
      ? defaultServerConnectionPaths()
      : undefined;
  if (!defaults && (!values.has("--data-dir") || !values.has("--token-file")))
    throw new Error("--data-dir and --token-file are required");
  if (absolute && (!isAbsolute(values.get("--data-dir")!) || !isAbsolute(values.get("--token-file")!)))
    throw new Error("Managed service paths must be absolute");
  const port = Number(values.get("--port") ?? "0");
  if (!/^[0-9]+$/.test(values.get("--port") ?? "0") || !Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error("Invalid port");
  const publicOrigin = values.has("--public-origin")
    ? canonicalServerOrigin(values.get("--public-origin")!)
    : undefined;
  const bind = values.get("--bind") ?? (defaults && !publicOrigin ? "127.0.0.1" : "0.0.0.0");
  if (!["0.0.0.0", "127.0.0.1"].includes(bind))
    throw new Error("--bind must be 0.0.0.0 or 127.0.0.1 so the private probe remains reachable");
  for (const name of ["--codex", "--claude"])
    if (values.has(name) && !isAbsolute(values.get(name)!))
      throw new Error(`${name} must be an absolute executable path`);
  return {
    ...(role ? { role } : {}),
    ...(defaults ?? { dataDir: resolve(values.get("--data-dir")!), tokenFile: resolve(values.get("--token-file")!) }),
    port,
    bind,
    publicOrigin,
    explicitPrograms: (["codex", "claude"] as const).filter((engine) => values.has(`--${engine}`)),
    executable: values.has("--codex")
      ? await resolveCodexExecutable(values.get("--codex")!)
      : await resolveCodexExecutable().catch(() => undefined),
    claudeExecutable: values.has("--claude")
      ? await resolveClaudeExecutable(values.get("--claude")!)
      : await resolveClaudeExecutable().catch(() => undefined),
  };
}
export async function startRuntime(
  options: RuntimeOptions,
  startup: {
    cron?: boolean;
    groupCoordinator?: boolean;
    startGroupCoordinator?: boolean;
    localBrowserControlCapability?: string;
    localBrowserProvider?: boolean;
  } = {},
  instanceId?: string,
  browserHost?: BrowserHostPort,
) {
  const { dataDir, tokenFile, connectionDescriptor, port, executable, claudeExecutable } = options;
  if (!["0.0.0.0", "127.0.0.1"].includes(options.bind ?? "0.0.0.0")) throw new Error("Invalid runtime bind address");
  if (options.publicOrigin !== undefined)
    options = { ...options, publicOrigin: canonicalServerOrigin(options.publicOrigin) };
  const cron = startup.cron ?? true,
    groupCoordinator = startup.groupCoordinator ?? true;
  if (startup.localBrowserProvider && (browserHost || !groupCoordinator))
    throw Error("Local browser binding requires an independent primary");
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  if (connectionDescriptor) {
    const info = await lstat(dataDir);
    if (!info.isDirectory() || info.uid !== process.getuid?.() || info.mode & 0o077)
      throw Error("The default Server data directory must be owned by the current user and private");
  }
  await mkdir(dirname(tokenFile), { recursive: true, mode: 0o700 });
  const releaseLock = await acquireRuntimeLock(dataDir);
  let token: string;
  let createdToken = false;
  const rollbackCredential = async () => {
    if (connectionDescriptor && createdToken) await rm(tokenFile, { force: true });
  };
  let store: RuntimeStorage;
  try {
    try {
      const info = await lstat(tokenFile);
      if (!info.isFile()) throw new Error("Token path must be a regular file");
      if (info.mode & 0o077) throw new Error("Existing token file must have owner-only permissions");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await writeFile(tokenFile, randomBytes(32).toString("base64url") + "\n", { flag: "wx", mode: 0o600 });
      createdToken = true;
    }
    token = connectionDescriptor ? readServerToken(tokenFile) : (await readFile(tokenFile, "utf8")).trim();
    if (token.length < 32) throw new Error("Token file does not contain a valid local secret");
    await chmod(tokenFile, 0o600);
    if (connectionDescriptor) await rm(connectionDescriptor, { force: true });
    store = new RuntimeStorage(resolve(dataDir, "runtime.sqlite"));
  } catch (error) {
    await rollbackCredential().finally(releaseLock);
    throw error;
  }
  let shutdown = false;
  const localDashboardPeers = connectionDescriptor ? new WeakSet<Socket>() : undefined;
  let service: RuntimeService;
  let app: ReturnType<typeof buildRuntimeApi>;
  try {
    service = new RuntimeService({
      store,
      instanceId,
      browserHost,
      groupCoordinator,
      executable,
      claudeExecutable,
      explicitPrograms: options.explicitPrograms,
      agentDataDirectory: resolve(dataDir, "agents"),
      knowledgeDirectory: resolve(dataDir, "knowledge"),
    });
    service.resources.initializeNative(homedir(), process.env);
    await service.engineDiagnostics.inspectStartup();
    app = buildRuntimeApi({
      service,
      token,
      publicOrigin: options.publicOrigin,
      localDashboardPeers,
      localBrowserControlCapability: browserHost ? startup.localBrowserControlCapability : undefined,
      acceptsMutations: (_method, url) => !shutdown || /^\/remote-hosts\/[0-9a-f-]{36}\/(?:connect|stop)$/.test(url),
    });
  } catch (error) {
    store.close();
    await rollbackCredential().finally(releaseLock);
    throw error;
  }
  let localProvider: Awaited<ReturnType<typeof startLocalBrowserProvider>> | undefined;
  let localDashboard: Awaited<ReturnType<typeof startLocalDashboardListener>> | undefined;
  let ready = false;
  let stopping: Promise<void> | undefined;
  const stop = (detachRemotes = false) =>
    (stopping ??= (async () => {
      shutdown = true;
      localProvider?.seal();
      if (detachRemotes) await localProvider?.drain();
      const results = await Promise.allSettled([service.stopOwnedExecutions(detachRemotes), localProvider?.drain()]);
      const errors = results
        .filter((result): result is PromiseRejectedResult => result.status === "rejected")
        .map((result) => result.reason);
      if (errors.length === 1) throw errors[0];
      if (errors.length) throw new AggregateError(errors, "本机运行时及浏览器通道收尾未确认，不能仅断远端退出。");
      await localProvider?.close();
      await app.close();
      await localDashboard?.close();
      store.close();
      if (connectionDescriptor) await rm(connectionDescriptor, { force: true });
      if (!ready) await rollbackCredential();
      await releaseLock();
    })().catch((error) => {
      stopping = undefined;
      throw error;
    }));
  try {
    for (const tools of [service.groupTools, service.browserTools, service.knowledgeTools]) await tools.start();
    await app.listen({ host: options.bind ?? "0.0.0.0", port });
    const bound = app.server.address();
    if (!bound || typeof bound === "string") throw new Error("Invalid runtime listener");
    const address = new URL(`http://127.0.0.1:${bound.port}`).origin;
    app.runtimeProbeAuthority = new URL(address).host;
    if (startup.localBrowserProvider) localProvider = await startLocalBrowserProvider(service, dataDir);
    if (localDashboardPeers) localDashboard = await startLocalDashboardListener(app.server, localDashboardPeers);
    if (cron) service.cron.start();
    if (groupCoordinator && startup.startGroupCoordinator !== false) service.groups.start();
    service.startBrowserContinuations();
    if (connectionDescriptor && localDashboard) {
      const temp = `${connectionDescriptor}.${randomUUID()}.tmp`;
      try {
        await writeFile(
          temp,
          JSON.stringify({ origin: address, tokenFile, socketPath: localDashboard.socketPath }) + "\n",
          { flag: "wx", mode: 0o600 },
        );
        await rename(temp, connectionDescriptor);
      } finally {
        await rm(temp, { force: true });
      }
    }
    ready = true;
    return {
      address,
      service,
      stop,
      ...(localProvider ? { browserBindingDescriptorPath: localProvider.descriptorPath } : {}),
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
