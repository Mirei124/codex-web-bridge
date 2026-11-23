#!/usr/bin/env node
import { randomUUID, randomBytes } from "node:crypto";
import { IpcBrowserHost } from "./browser/ipc-port.js";
import { RuntimeShutdownError } from "./service-errors.js";
import { runtimeOptions, startRuntime } from "./bootstrap.js";
import { serviceCommand } from "./service-daemon.js";

const desktopBrowserIpc = process.env.CWB_DESKTOP_BROWSER_IPC === "1";
delete process.env.CWB_DESKTOP_BROWSER_IPC; // Private owned-parent startup marker, never inherited by engines/tools.

function notifyParent(message: {
  type: string;
  address?: string;
  remoteOnly?: boolean;
  localBrowserControlCapability?: string;
  browserBindingDescriptorPath?: string;
}) {
  if (process.connected) process.send?.(message, () => {});
}
async function foreground(args: string[]) {
  const options = await runtimeOptions(args, false, "foreground");
  const instanceId = randomUUID();
  const browserHost = desktopBrowserIpc ? await IpcBrowserHost.connect(process, instanceId) : undefined;
  const localBrowserControlCapability = browserHost ? randomBytes(32).toString("base64url") : undefined;
  let runtime;
  try {
    runtime = await startRuntime(
      options,
      { cron: true, groupCoordinator: true, localBrowserControlCapability, localBrowserProvider: !desktopBrowserIpc },
      instanceId,
      browserHost,
    );
  } catch (error) {
    browserHost?.dispose();
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE")
      throw Error(`Server port ${options.port} is already in use. Retry with --port 0 or another free port.`);
    throw error;
  }
  console.info(`Runtime listening at ${runtime.address}; local token file: ${options.tokenFile}`);
  if (options.connectionDescriptor) console.info(`Local Dashboard discovery: ${options.connectionDescriptor}`);
  if (runtime.browserBindingDescriptorPath)
    console.info(`Local browser binding: ${runtime.browserBindingDescriptorPath}`);
  notifyParent({
    type: "cwb.runtime.ready",
    ...(runtime.browserBindingDescriptorPath
      ? { browserBindingDescriptorPath: runtime.browserBindingDescriptorPath }
      : {}),
    address: runtime.address,
    ...(localBrowserControlCapability ? { localBrowserControlCapability } : {}),
  });
  let stopping = false;
  const stop = async (detachRemotes = false) => {
    if (stopping) return;
    stopping = true;
    try {
      await runtime.stop(detachRemotes);
      browserHost?.dispose();
      if (process.connected) process.disconnect();
    } catch (error) {
      stopping = false;
      notifyParent({
        type: "cwb.runtime.shutdownFailed",
        remoteOnly: error instanceof RuntimeShutdownError && error.remoteOnly,
      });
      console.error(
        "Shutdown could not confirm all owned executions stopped; service remains available for inspection",
      );
    }
  };
  process.on("disconnect", () => void stop());
  if (process.send && !process.connected) void stop();
  process.on("message", (message) => {
    if ((message as { type?: string })?.type === "cwb.runtime.shutdown")
      void stop((message as { detachRemotes?: boolean }).detachRemotes === true);
  });
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
}
const args = process.argv.slice(2);
(args.length === 1 && args[0] === "--help"
  ? Promise.resolve(
      console.info(
        "Usage: cwb-server [--data-dir PATH --token-file PATH] [--port PORT] [--bind 0.0.0.0|127.0.0.1] [--public-origin HTTP_OR_HTTPS_ORIGIN] [--codex ABSOLUTE_PATH] [--claude ABSOLUTE_PATH]\nRun cwb-server without arguments to start a local primary in ~/.local/share/cwb-server. Run cwb-dashboard in a second terminal after the Server prints its listening address.\nManaged: cwb-server service start --data-dir PATH --token-file PATH [other options] [--role primary|worker]; service status|stop --data-dir ABSOLUTE_PATH [--role primary|worker] [--instance-id UUID for stop]\nPrivate credential read (SSH only): cwb-server service credential-read --data-dir ABSOLUTE_PATH --role worker --instance-id UUID --token-file ABSOLUTE_PATH\nNetwork access requires --public-origin. Default local startup binds 127.0.0.1. With explicit data paths or a public origin, the default bind is 0.0.0.0. HTTPS is provided by your reverse proxy.\nIndependent primary Servers publish a private Local browser binding descriptor; owned IPC and worker Servers do not. Pass the descriptor explicitly to a same-machine Electron provider; other clients read browser state only.",
      ),
    )
  : args[0] === "service"
    ? serviceCommand(args.slice(1))
    : foreground(args)
).catch((error) => {
  if (args[0] === "service")
    console.info(
      JSON.stringify({
        protocolVersion: 1,
        operation: args[1],
        ok: false,
        error: {
          code: "SERVICE_ERROR",
          message: error instanceof Error ? error.message : "Runtime service operation failed",
        },
      }),
    );
  else console.error(error instanceof Error ? error.message : "Runtime startup failed");
  process.exitCode = 1;
  if (process.connected) process.disconnect();
});
