import { confirmProcessGroupPermissionRace } from "@cwb/runtime-core";
import { EventEmitter } from "node:events";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { access, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import type { CodexTransport } from "@cwb/codex-client";

export async function resolveCodexExecutable(command = "codex"): Promise<string> {
  const candidates = isAbsolute(command)
    ? [command]
    : (process.env.PATH ?? "")
        .split(delimiter)
        .filter(isAbsolute)
        .map((directory) => join(directory, command));
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      return await realpath(candidate);
    } catch {
      /* Continue PATH lookup. */
    }
  }
  throw new Error("Codex executable was not found; provide an absolute executable path");
}

export function nativeCodexStdioArguments(indexRoot?: string) {
  return [
    "-c",
    "check_for_update_on_startup=false",
    "-c",
    "features.daemon_auto_start=false",
    ...(indexRoot !== undefined ? ["-c", `sqlite_home=${JSON.stringify(indexRoot)}`] : []),
    "app-server",
    "--listen",
    "stdio://",
  ];
}

/** JSONL framing only; handshake, RPC correlation and approvals remain in CodexClient. */
export class StdioCodexTransport extends EventEmitter implements CodexTransport {
  readyState = 0;
  readonly child: ChildProcessWithoutNullStreams;
  private readonly exited: Promise<void>;
  private stopping?: Promise<void>;
  private buffer = "";

  constructor(
    executable: string,
    cwd: string,
    args = ["-c", "check_for_update_on_startup=false", "app-server", "--listen", "stdio://"],
    environment?: NodeJS.ProcessEnv,
  ) {
    super();
    if (!isAbsolute(executable) || !isAbsolute(cwd))
      throw new Error("Executable and working directory must be absolute paths");
    if (process.platform === "win32")
      throw new Error("Confirmed Codex process-tree shutdown is not yet supported on Windows");
    this.child = spawn(executable, args, {
      cwd,
      stdio: "pipe",
      detached: true,
      windowsHide: true,
      env: environment,
    });
    // Drain diagnostics without logging account paths or approval payloads.
    this.child.stderr.resume();
    this.exited = new Promise((resolve) => {
      this.child.once("exit", () => resolve());
      this.child.once("error", () => resolve());
    });
    this.child.once("spawn", () => {
      this.readyState = 1;
      this.emit("open");
    });
    this.child.once("error", (error) => this.emit("error", error));
    this.child.once("close", (code, signal) => {
      this.readyState = 3;
      this.emit("close", code ?? 1, Buffer.from(signal ?? "process exited"));
    });
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      if (this.buffer.length > 8 * 1024 * 1024) {
        this.emit("error", new Error("Codex stdio frame exceeds size limit"));
        try {
          this.close();
        } catch (error) {
          // An untrusted frame must not throw a signal failure out of the stream callback.
          // Explicit stop() still propagates the failure and retains execution ownership.
          this.emit("error", error);
        }
        return;
      }
      let newline: number;
      while ((newline = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, newline).trim();
        this.buffer = this.buffer.slice(newline + 1);
        if (line) this.emit("message", line);
      }
    });
    this.child.stdin.on("error", (error) => this.emit("error", error));
  }

  send(data: string, callback?: (error?: Error) => void): void {
    if (this.readyState !== 1) {
      callback?.(new Error("Codex stdio transport is not open"));
      return;
    }
    this.child.stdin.write(data + "\n", (error) => callback?.(error ?? undefined));
  }

  close(): void {
    if (this.readyState !== 3) this.readyState = 2;
    this.signalGroup("SIGTERM");
  }

  /** Confirm the owned POSIX group, including inherited MCP children, has exited. */
  stop(): Promise<void> {
    if (this.stopping) return this.stopping;
    this.stopping = this.stopOwned().catch((error) => {
      this.stopping = undefined;
      throw error;
    });
    return this.stopping;
  }

  private async stopOwned(): Promise<void> {
    const timeoutMs = 3000;
    let deadline = Date.now() + timeoutMs;
    try {
      this.close();
      if (await this.waitForExit(deadline)) return;
      deadline = Date.now() + timeoutMs;
      this.signalGroup("SIGKILL");
      if (!(await this.waitForExit(deadline))) throw new Error("Timed out confirming owned Codex process group exit");
    } catch (error) {
      await confirmProcessGroupPermissionRace(
        error,
        () => this.child.exitCode !== null || this.child.signalCode !== null,
        () => this.groupAlive(),
        deadline - Date.now(),
      );
    }
  }

  private signalGroup(signal: NodeJS.Signals): void {
    if (!this.child.pid) return;
    try {
      process.kill(-this.child.pid, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  }

  private groupAlive(): boolean {
    if (!this.child.pid) return false;
    try {
      process.kill(-this.child.pid, 0);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
      throw error;
    }
  }

  private async waitForExit(deadline: number): Promise<boolean> {
    while (this.groupAlive()) {
      if (Date.now() >= deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await this.exited;
    return true;
  }
}
