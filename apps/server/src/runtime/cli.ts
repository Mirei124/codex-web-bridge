import { runtimeOptions, startRuntime } from "./bootstrap.js";
import { serviceCommand } from "./service-daemon.js";

function notifyParent(message: { type: string; address?: string }) {
  if (process.connected) process.send?.(message, () => {});
}
async function foreground(args: string[]) {
  const options = await runtimeOptions(args),
    runtime = await startRuntime(options);
  console.info(`Runtime listening at ${runtime.address}; local token file: ${options.tokenFile}`);
  notifyParent({ type: "cwb.runtime.ready", address: runtime.address });
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    try {
      await runtime.stop();
      if (process.connected) process.disconnect();
    } catch {
      stopping = false;
      notifyParent({ type: "cwb.runtime.shutdownFailed" });
      console.error(
        "Shutdown could not confirm all owned executions stopped; service remains available for inspection",
      );
    }
  };
  process.on("disconnect", () => void stop());
  if (process.send && !process.connected) void stop();
  process.on("message", (message) => {
    if ((message as { type?: string })?.type === "cwb.runtime.shutdown") void stop();
  });
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
}
const args = process.argv.slice(2);
(args[0] === "service" ? serviceCommand(args.slice(1)) : foreground(args)).catch((error) => {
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
