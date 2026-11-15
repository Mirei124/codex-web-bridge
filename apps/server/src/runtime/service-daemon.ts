import { credentialOptions, credentialFailure, readPrivateCredential } from "./private-credential.js";
import { canonicalServerOrigin } from "@cwb/runtime-core";
import { applicationCommand, currentApplicationEntry } from "./application-entry.js";
import { createServer, createConnection, type Socket } from "node:net";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join, parse } from "node:path";
import { acquireRuntimeLock } from "./instance-lock.js";
import { runtimeOptions, startRuntime, type RuntimeOptions } from "./bootstrap.js";

export const serviceProtocolVersion = 1;
export interface Discovery {
  role: "primary" | "worker";
  protocolVersion: 1;
  instanceId: string;
  pid: number;
  address: string;
  publicOrigin?: string;
  bind?: string;
  browserBindingDescriptorPath?: string;
}
export interface ServiceStatus extends Discovery {
  phase: "ready" | "stopping" | "stop_failed" | "stopped";
  cron: "running" | "suspended";
  healthy: boolean;
}
interface Request {
  role: "primary" | "worker";
  protocolVersion: 1;
  instanceId: string;
  operation: "status" | "stop";
}
interface Reply {
  protocolVersion: 1;
  instanceId: string;
  ok: boolean;
  status: ServiceStatus;
  error?: { code: string; message: string };
}
const optionalStat = (path: string) =>
  lstat(path).catch((error) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  });
const MAX_FRAME = 16_384,
  TIMEOUT = 30_000;
export function servicePaths(dataDir: string) {
  if (process.platform === "win32") throw new Error("Managed runtime services require Unix domain sockets");
  if (!isAbsolute(dataDir) || dataDir.includes("\0")) throw new Error("--data-dir must be an absolute path");
  const socket = join(dataDir, "runtime-control.sock");
  if (Buffer.byteLength(socket) > 100)
    throw new Error("Managed runtime socket path is too long; choose a shorter data directory");
  return { socket, discovery: join(dataDir, "runtime-service.json") };
}
async function noSymlinks(path: string) {
  let cursor = parse(path).root;
  for (const part of path.slice(cursor.length).split("/").filter(Boolean)) {
    cursor = join(cursor, part);
    try {
      if ((await lstat(cursor)).isSymbolicLink())
        throw new Error("Managed service paths cannot contain symbolic links");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}
async function privateType(path: string, type: "directory" | "file" | "socket") {
  const info = await lstat(path);
  if (
    info.isSymbolicLink() ||
    !(type === "directory" ? info.isDirectory() : type === "socket" ? info.isSocket() : info.isFile()) ||
    (info.mode & 0o077) !== 0 ||
    (process.getuid && info.uid !== process.getuid())
  )
    throw new Error(`Managed service ${type} must have owner-only permissions and the expected type`);
  return info;
}
async function readRecord(path: string): Promise<Discovery> {
  const info = await privateType(path, "file");
  if (info.size > MAX_FRAME) throw new Error("Invalid service discovery record");
  let value: Discovery;
  try {
    value = JSON.parse(await readFile(path, "utf8")) as Discovery;
  } catch {
    throw new Error("Invalid service discovery record");
  }
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some(
      (key) =>
        ![
          "address",
          "instanceId",
          "pid",
          "protocolVersion",
          "role",
          "bind",
          "publicOrigin",
          "browserBindingDescriptorPath",
        ].includes(key),
    ) ||
    value.protocolVersion !== 1 ||
    !["primary", "worker"].includes(value.role) ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value.instanceId) ||
    !Number.isSafeInteger(value.pid) ||
    value.pid <= 0
  )
    throw new Error("Invalid service discovery identity or protocol");
  if (
    value.browserBindingDescriptorPath !== undefined &&
    (value.role !== "primary" ||
      typeof value.browserBindingDescriptorPath !== "string" ||
      !isAbsolute(value.browserBindingDescriptorPath) ||
      value.browserBindingDescriptorPath.length > 4096 ||
      /[\0\r\n]/.test(value.browserBindingDescriptorPath))
  )
    throw Error("Invalid private browser binding metadata");
  if (value.bind !== undefined && !["0.0.0.0", "127.0.0.1"].includes(value.bind))
    throw new Error("Invalid service bind address");
  if (value.publicOrigin !== undefined && canonicalServerOrigin(value.publicOrigin) !== value.publicOrigin)
    throw new Error("Invalid service public origin");
  let url: URL;
  try {
    url = new URL(value.address);
  } catch {
    throw new Error("Invalid service discovery address");
  }
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    Number(url.port || 80) < 1 ||
    url.origin !== value.address
  )
    throw new Error("Invalid service discovery address");
  return value;
}
export async function readServiceDiscovery(dataDir: string): Promise<Discovery | undefined> {
  const paths = servicePaths(dataDir);
  await noSymlinks(dataDir);
  try {
    await privateType(dataDir, "directory");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  try {
    const value = await readRecord(paths.discovery);
    await privateType(paths.socket, "socket");
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      // A discovery record with a missing socket is unconfirmed, not a stopped receipt.
      const record = await optionalStat(paths.discovery),
        socket = await optionalStat(paths.socket),
        lock = await optionalStat(join(dataDir, "runtime.lock")),
        owner = await optionalStat(join(dataDir, "runtime-service.lock"));
      if (record || socket || lock || owner)
        throw new Error("Service discovery is incomplete; inspect the service before restarting");
      return;
    }
    throw new Error("Service discovery could not be validated; inspect its ownership, permissions and protocol");
  }
}
export async function serviceRequest(
  dataDir: string,
  discovery: Discovery,
  operation: "status" | "stop",
  timeout = TIMEOUT,
): Promise<Reply> {
  const paths = servicePaths(dataDir);
  await privateType(paths.socket, "socket");
  return new Promise((resolve, reject) => {
    const socket = createConnection(paths.socket);
    let buffer = "",
      done = false;
    const finish = (error?: Error, value?: Reply) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      error ? reject(error) : resolve(value!);
    };
    const timer = setTimeout(
      () => finish(new Error("Service control timed out; operation result is unconfirmed")),
      timeout,
    );
    socket.once("error", () => finish(new Error("Service control is unavailable; operation result is unconfirmed")));
    socket.once("connect", () =>
      socket.write(
        JSON.stringify({ protocolVersion: 1, instanceId: discovery.instanceId, role: discovery.role, operation }) +
          "\n",
      ),
    );
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (Buffer.byteLength(buffer) > MAX_FRAME) return finish(new Error("Invalid service control response"));
      if (!buffer.includes("\n")) return;
      try {
        const value = JSON.parse(buffer.slice(0, buffer.indexOf("\n"))) as Reply;
        if (
          value.protocolVersion !== 1 ||
          value.instanceId !== discovery.instanceId ||
          typeof value.ok !== "boolean" ||
          value.status?.instanceId !== discovery.instanceId ||
          value.status.pid !== discovery.pid ||
          value.status.role !== discovery.role ||
          value.status.address !== discovery.address ||
          value.status.bind !== discovery.bind ||
          value.status.publicOrigin !== discovery.publicOrigin ||
          value.status.browserBindingDescriptorPath !== discovery.browserBindingDescriptorPath ||
          value.status.protocolVersion !== 1 ||
          !["running", "suspended"].includes(value.status.cron) ||
          typeof value.status.healthy !== "boolean" ||
          !["ready", "stopping", "stop_failed", "stopped"].includes(value.status.phase)
        )
          throw new Error();
        if (operation === "stop" && value.ok && value.status.phase !== "stopped") throw new Error();
        finish(undefined, value);
      } catch {
        finish(new Error("Service response identity or protocol did not match"));
      }
    });
    socket.once("close", () => finish(new Error("Service control closed without a confirmed result")));
  });
}
async function publish(path: string, discovery: Discovery) {
  const temp = path + "." + discovery.instanceId + ".tmp";
  try {
    await writeFile(temp, JSON.stringify(discovery) + "\n", { flag: "wx", mode: 0o600 });
    await rename(temp, path);
  } finally {
    await unlink(temp).catch(() => {});
  }
}
async function clearStaleSocket(path: string, remove = true) {
  try {
    await privateType(path, "socket");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  const available = await new Promise<boolean>((resolve) => {
    const socket = createConnection(path);
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(true);
    }, 1000);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(true);
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      socket.destroy();
      resolve((error as NodeJS.ErrnoException).code !== "ECONNREFUSED");
    });
  });
  if (available) throw new Error("An existing service control socket is active or cannot be safely recovered");
  if (remove) await unlink(path);
}
async function assertRecoverable(dataDir: string) {
  const paths = servicePaths(dataDir),
    record = await readRecord(paths.discovery);
  let dead = false;
  try {
    process.kill(record.pid, 0);
  } catch (error) {
    dead = (error as NodeJS.ErrnoException).code === "ESRCH";
  }
  if (!dead) throw new Error("Existing service owner is alive or cannot be verified; inspect it before restarting");
  await clearStaleSocket(paths.socket, false);
}
/** A failed stop retains this control plane and the runtime owner for an explicit retry. */
interface ManagedRuntime {
  address: string;
  browserBindingDescriptorPath?: string;
  service: { health(): { healthy: boolean }; cron: { start(): void; isReady(): boolean }; groups: { start(): void } };
  stop(): Promise<void>;
}
export async function runManagedService(
  options: RuntimeOptions,
  instanceId: string,
  hooks: {
    boot?: (options: RuntimeOptions, cron: boolean) => Promise<ManagedRuntime>;
    ready?: (status: ServiceStatus) => void;
    closed?: () => void;
  } = {},
) {
  const paths = servicePaths(options.dataDir);
  await noSymlinks(options.dataDir);
  await noSymlinks(options.tokenFile);
  const role = options.role ?? "worker";
  if (role !== "primary" && role !== "worker") throw new Error("Invalid managed service role");
  options = {
    ...options,
    role,
    ...(options.publicOrigin ? { publicOrigin: canonicalServerOrigin(options.publicOrigin) } : {}),
  };
  await mkdir(options.dataDir, { recursive: true, mode: 0o700 });
  await privateType(options.dataDir, "directory");
  // Retain control-file ownership after the database lock is released, until all old control cleanup finishes.
  const releaseOwner = await acquireRuntimeLock(options.dataDir, "runtime-service");
  let requestedStop = false;
  const earlyStop = () => {
    requestedStop = true;
  };
  process.on("SIGTERM", earlyStop);
  process.on("SIGINT", earlyStop);
  let runtime: ManagedRuntime;
  try {
    runtime = await (
      hooks.boot ??
      ((value, cron) =>
        startRuntime(
          value,
          {
            cron,
            groupCoordinator: role === "primary",
            startGroupCoordinator: false,
            localBrowserProvider: role === "primary",
          },
          instanceId,
        ))
    )(options, false);
  } catch (error) {
    process.removeListener("SIGTERM", earlyStop);
    process.removeListener("SIGINT", earlyStop);
    await releaseOwner();
    throw error;
  }

  let phase: ServiceStatus["phase"] = "ready",
    stopping: Promise<void> | undefined;
  const identity: Discovery = {
    protocolVersion: 1,
    instanceId,
    role,
    pid: process.pid,
    address: runtime.address,
    ...(runtime.browserBindingDescriptorPath
      ? { browserBindingDescriptorPath: runtime.browserBindingDescriptorPath }
      : {}),
    bind: options.bind ?? "0.0.0.0",
    ...(options.publicOrigin ? { publicOrigin: options.publicOrigin } : {}),
  };
  const status = (): ServiceStatus => ({
    ...identity,
    phase,
    cron: phase === "ready" && runtime.service.cron.isReady() ? "running" : "suspended",
    healthy: phase !== "stopped" && runtime.service.health().healthy,
  });
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.setTimeout(TIMEOUT, () => socket.destroy());
    let input = "",
      handled = false;
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      if (handled) return;
      input += chunk.toString("utf8");
      if (Buffer.byteLength(input) > MAX_FRAME) {
        socket.destroy();
        return;
      }
      if (!input.includes("\n")) return;
      handled = true;
      let request: Request;
      try {
        request = JSON.parse(input.slice(0, input.indexOf("\n"))) as Request;
      } catch {
        socket.destroy();
        return;
      }
      if (
        !request ||
        typeof request !== "object" ||
        Array.isArray(request) ||
        Object.keys(request).sort().join(",") !== "instanceId,operation,protocolVersion,role" ||
        request.protocolVersion !== 1 ||
        request.instanceId !== instanceId ||
        request.role !== role ||
        !["status", "stop"].includes(request.operation)
      ) {
        socket.end(
          JSON.stringify({
            protocolVersion: 1,
            instanceId,
            ok: false,
            status: status(),
            error: { code: "IDENTITY_MISMATCH", message: "Service identity or protocol did not match" },
          }) + "\n",
        );
        return;
      }
      if (request.operation === "status") {
        socket.end(JSON.stringify({ protocolVersion: 1, instanceId, ok: true, status: status() }) + "\n");
        return;
      }
      void stop().then(
        () => {
          socket.end(JSON.stringify({ protocolVersion: 1, instanceId, ok: true, status: status() }) + "\n");
          finishControl(socket);
        },
        () =>
          socket.end(
            JSON.stringify({
              protocolVersion: 1,
              instanceId,
              ok: false,
              status: status(),
              error: {
                code: "STOP_UNCONFIRMED",
                message: "Owned execution shutdown was not confirmed; inspect status and explicitly retry",
              },
            }) + "\n",
          ),
      );
    });
  });
  const stop = () =>
    (stopping ??= (async () => {
      phase = "stopping";
      try {
        await runtime.stop();
        phase = "stopped";
      } catch (error) {
        phase = "stop_failed";
        stopping = undefined;
        throw error;
      }
    })());
  let finishing = false;
  const finishControl = (reply?: Socket) => {
    if (finishing) return;
    finishing = true;
    const cleanup = async () => {
      for (const socket of sockets) if (socket !== reply) socket.destroy();
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
      const current = await readFile(paths.discovery, "utf8").catch(() => "");
      if (current === JSON.stringify(identity) + "\n") await unlink(paths.discovery);
      process.removeListener("SIGTERM", signalStop);
      process.removeListener("SIGINT", signalStop);
      await releaseOwner();
      hooks.closed?.();
    };
    void cleanup().catch(() => {
      process.exitCode = 1;
    });
  };
  const signalStop = () => {
    void stop().then(
      () => finishControl(),
      () => {},
    );
  };
  process.removeListener("SIGTERM", earlyStop);
  process.removeListener("SIGINT", earlyStop);
  process.on("SIGTERM", signalStop);
  process.on("SIGINT", signalStop);
  try {
    if (requestedStop) {
      await stop();
      process.removeListener("SIGTERM", signalStop);
      process.removeListener("SIGINT", signalStop);
      await releaseOwner();
      hooks.closed?.();
      return;
    }
    const previous = await lstat(paths.discovery).catch((error) => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return undefined;
    });
    if (previous) await assertRecoverable(options.dataDir);
    else if (await optionalStat(paths.socket)) throw new Error("Unidentified service socket requires inspection");
    await clearStaleSocket(paths.socket);
    // Reject malformed or publicly-readable stale records instead of overwriting them.
    try {
      await privateType(paths.discovery, "file");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(paths.socket, resolve);
    });
    await chmod(paths.socket, 0o600);
    await publish(paths.discovery, identity);
    // Scheduling starts only after both the loopback runtime and its owned
    // instance control/discovery are ready. The explicit role alone determines group coordination.
    runtime.service.cron.start();
    if (role === "primary") runtime.service.groups.start();
    hooks.ready?.(status());
  } catch (error) {
    process.removeListener("SIGTERM", signalStop);
    process.removeListener("SIGINT", signalStop);
    await runtime.stop();
    if (server.listening) {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    const currentDiscovery = await readFile(paths.discovery, "utf8").catch(() => "");
    if (currentDiscovery === JSON.stringify(identity) + "\n") await unlink(paths.discovery);
    await releaseOwner();
    throw error;
  }
}
async function launch(options: RuntimeOptions, args: string[]) {
  const instanceId = randomUUID();
  const command = applicationCommand(currentApplicationEntry(), [
    "service",
    "serve",
    "--instance",
    instanceId,
    ...args,
  ]);
  const child = spawn(command.program, command.args, {
    detached: true,
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
  });
  try {
    const status = await new Promise<ServiceStatus>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("Service startup timed out; inspect status before retrying"));
      }, 20_000);
      const cleanup = () => {
        clearTimeout(timer);
        child.removeListener("error", failed);
        child.removeListener("exit", exited);
        child.removeListener("message", message);
      };
      const failed = () => {
        cleanup();
        reject(new Error("Managed service could not start"));
      };
      const exited = () => failed();
      const message = (value: unknown) => {
        const data = value as { type?: string; status?: ServiceStatus };
        if (data.type === "cwb.service.failed") {
          failed();
          return;
        }
        if (data.type !== "cwb.service.ready") return;
        if (
          data.status?.instanceId !== instanceId ||
          data.status.pid !== child.pid ||
          data.status.role !== (options.role ?? "worker")
        ) {
          failed();
          return;
        }
        cleanup();
        resolve(data.status);
      };
      child.once("error", failed);
      child.once("exit", exited);
      child.on("message", message);
    });
    const discovery = await readServiceDiscovery(options.dataDir);
    if (!discovery || discovery.instanceId !== instanceId || discovery.role !== (options.role ?? "worker"))
      throw new Error("Started service identity could not be verified");
    const confirmed = await serviceRequest(options.dataDir, discovery, "status");
    if (!confirmed.ok || confirmed.status.phase !== "ready") throw new Error("Started service was not ready");
    child.disconnect();
    child.unref();
    return status;
  } catch (error) {
    // Only this launcher's own child can be asked to stop. Never signal a discovery/PID-file PID.
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      const exited = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          child.removeListener("exit", done);
          resolve(false);
        }, 5000);
        const done = () => {
          clearTimeout(timer);
          resolve(true);
        };
        child.once("exit", done);
      });
      if (!exited) {
        if (child.connected) child.disconnect();
        child.unref();
        throw new Error("Service startup failed and owned cleanup is unconfirmed; inspect status before retrying");
      }
    }
    throw error;
  }
}
async function credentialReadCommand(args: string[]) {
  try {
    const options = credentialOptions(args);
    servicePaths(options.dataDir);
    const inspect = async () => {
      const discovery = await readServiceDiscovery(options.dataDir);
      if (!discovery || discovery.role !== "worker" || discovery.instanceId !== options.instanceId)
        throw Error(credentialFailure);
      const reply = await serviceRequest(options.dataDir, discovery, "status");
      if (!reply.ok || reply.status.phase !== "ready" || !reply.status.healthy || reply.status.role !== "worker")
        throw Error(credentialFailure);
      return discovery;
    };
    const before = await inspect();
    const token = readPrivateCredential(options.tokenFile);
    const after = await inspect();
    if (
      before.pid !== after.pid ||
      before.address !== after.address ||
      before.bind !== after.bind ||
      before.publicOrigin !== after.publicOrigin
    )
      throw Error(credentialFailure);
    console.info(
      JSON.stringify({
        protocolVersion: 1,
        operation: "credential-read",
        ok: true,
        role: "worker",
        instanceId: options.instanceId,
        token,
      }),
    );
  } catch {
    throw Error(credentialFailure);
  }
}
export async function serviceCommand(args: string[]) {
  const operation = args[0],
    rest = args.slice(1);
  if (operation === "credential-read") return credentialReadCommand(rest);
  if (!["start", "status", "stop", "serve"].includes(operation))
    throw new Error("Usage: service start|status|stop --data-dir ABSOLUTE_PATH");
  if (operation === "serve") {
    if (
      rest[0] !== "--instance" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(rest[1] ?? "") ||
      !process.connected
    )
      throw new Error("Managed service entry requires its owned launcher");
    try {
      await runManagedService(await runtimeOptions(rest.slice(2), true, "managed"), rest[1], {
        ready: (status) => {
          if (process.connected) process.send?.({ type: "cwb.service.ready", status }, () => {});
        },
        closed: () => {
          if (process.connected) process.disconnect();
        },
      });
    } catch (error) {
      if (process.connected) process.send?.({ type: "cwb.service.failed" }, () => {});
      throw error;
    }
    return;
  }
  if (operation === "start") {
    const options = await runtimeOptions(rest, true, "managed");
    servicePaths(options.dataDir);
    await noSymlinks(options.tokenFile);
    await noSymlinks(options.dataDir);
    let existing: Discovery | undefined;
    try {
      existing = await readServiceDiscovery(options.dataDir);
    } catch {
      await assertRecoverable(options.dataDir);
    }
    if (existing) {
      let result: Reply | undefined;
      try {
        result = await serviceRequest(options.dataDir, existing, "status");
      } catch {
        await assertRecoverable(options.dataDir);
      }
      if (result)
        throw new Error(
          "A managed runtime service already exists; explicit start options were not applied. Stop it explicitly first.",
        );
    }
    const status = await launch(options, rest);
    console.info(JSON.stringify({ protocolVersion: 1, operation, ok: true, status }));
    return;
  }
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i],
      value = rest[i + 1];
    if (
      !["--data-dir", "--role", ...(operation === "stop" ? ["--instance-id"] : [])].includes(key) ||
      !value ||
      flags.has(key)
    )
      throw new Error("Expected --data-dir ABSOLUTE_PATH [--role primary|worker] [--instance-id UUID for stop]");
    flags.set(key, value);
  }
  const dataDir = flags.get("--data-dir"),
    expectedInstance = flags.get("--instance-id"),
    expectedRole = flags.get("--role");
  if (
    !dataDir ||
    (expectedRole !== undefined && expectedRole !== "primary" && expectedRole !== "worker") ||
    (expectedInstance !== undefined &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(expectedInstance))
  )
    throw new Error("Invalid service paths, instance or role");
  servicePaths(dataDir);
  const discovery = await readServiceDiscovery(dataDir);
  if (discovery && expectedRole && discovery.role !== expectedRole)
    throw new Error("Service role does not match; no control operation was sent");
  if (expectedInstance && discovery?.instanceId !== expectedInstance) {
    console.info(
      JSON.stringify({
        protocolVersion: 1,
        operation,
        ok: false,
        error: {
          code: "INSTANCE_MISMATCH",
          message: "Expected service instance is no longer current; no stop was sent",
        },
      }),
    );
    process.exitCode = 1;
    return;
  }
  if (!discovery) {
    console.info(
      JSON.stringify({ protocolVersion: 1, operation, ok: true, status: { phase: "stopped", cron: "suspended" } }),
    );
    return;
  }
  const result = await serviceRequest(dataDir, discovery, operation as "status" | "stop");
  console.info(
    JSON.stringify({
      protocolVersion: 1,
      operation,
      ok: result.ok,
      status: result.status,
      ...(result.error ? { error: result.error } : {}),
    }),
  );
  if (!result.ok) process.exitCode = 1;
}
