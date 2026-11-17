import { spawn } from "node:child_process";
import { canonicalServerOrigin } from "@cwb/runtime-core";
import type { LocalServiceStatus } from "@cwb/desktop-contracts";
import { localOperationId } from "./ledger.js";
const invalid = (): never => {
  throw Error("本机Server固定CLI回执未确认；请只读核对，不要重发原操作。");
};
export type LocalCliRunner = (executable: string, args: readonly string[]) => Promise<string>;
export const runLocalCli: LocalCliRunner = (executable, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(executable, [...args], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, NODE_OPTIONS: undefined, NODE_PATH: undefined },
    });
    const stdout: Buffer[] = [];
    let bytes = 0,
      stderr = 0,
      failed = false;
    let kill: ReturnType<typeof setTimeout> | undefined;
    const fail = () => {
      if (failed) return;
      failed = true;
      child.kill("SIGTERM");
      kill = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      }, 2000);
    };
    const timer = setTimeout(fail, 30000);
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 65536) fail();
      else stdout.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.length;
      if (stderr > 16384) fail();
    });
    child.once("error", () => {
      failed = true;
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (kill) clearTimeout(kill);
      if (failed || code !== 0) {
        reject(Error("本机Server固定命令未确认；不会自动重发。"));
        return;
      }
      try {
        resolve(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(stdout)));
      } catch {
        reject(Error("本机Server回执编码无效。"));
      }
    });
  });
export function localCliStatus(text: string, operation: "start" | "status" | "stop"): LocalServiceStatus {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return invalid();
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const result = value as Record<string, unknown>;
  if (
    Object.keys(result).some((key) => !["protocolVersion", "operation", "ok", "status"].includes(key)) ||
    result.protocolVersion !== 1 ||
    result.operation !== operation ||
    result.ok !== true ||
    !result.status ||
    typeof result.status !== "object" ||
    Array.isArray(result.status)
  )
    return invalid();
  const status = result.status as Record<string, unknown>;
  if (
    status.phase === "stopped" &&
    Object.keys(status).sort().join(",") === "cron,phase" &&
    status.cron === "suspended" &&
    operation !== "start"
  )
    return { phase: "stopped", cron: "suspended" };
  if (
    Object.keys(status).some(
      (key) =>
        ![
          "protocolVersion",
          "instanceId",
          "pid",
          "address",
          "role",
          "bind",
          "publicOrigin",
          "browserBindingDescriptorPath",
          "phase",
          "cron",
          "healthy",
        ].includes(key),
    ) ||
    status.protocolVersion !== 1 ||
    status.role !== "primary" ||
    !localOperationId(status.instanceId) ||
    !Number.isSafeInteger(status.pid) ||
    (status.pid as number) <= 0 ||
    typeof status.address !== "string" ||
    !["ready", "stopping", "stop_failed", "stopped"].includes(status.phase as string) ||
    !["running", "suspended"].includes(status.cron as string) ||
    typeof status.healthy !== "boolean"
  )
    return invalid();
  let address: string, publicOrigin: string | undefined;
  try {
    address = canonicalServerOrigin(status.address);
    if (new URL(address).hostname !== "127.0.0.1" || new URL(address).protocol !== "http:") return invalid();
    if (status.publicOrigin !== undefined) {
      if (typeof status.publicOrigin !== "string") return invalid();
      publicOrigin = canonicalServerOrigin(status.publicOrigin);
    }
  } catch {
    return invalid();
  }
  if (operation === "start" && (status.phase !== "ready" || status.healthy !== true)) return invalid();
  if (operation === "stop" && status.phase !== "stopped") return invalid();
  return {
    phase: status.phase as LocalServiceStatus["phase"],
    role: "primary",
    instanceId: status.instanceId,
    pid: status.pid as number,
    address,
    ...(publicOrigin ? { publicOrigin } : {}),
    healthy: status.healthy,
    cron: status.cron as LocalServiceStatus["cron"],
  };
}
