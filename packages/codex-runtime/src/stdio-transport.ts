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
    this.child = spawn(executable, args, { cwd, stdio: "pipe", windowsHide: true, env: environment });
    // Drain diagnostics without logging account paths or approval payloads.
    this.child.stderr.resume();
    this.exited = new Promise((resolve) => this.child.once("close", () => resolve()));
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
        this.close();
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
    if (this.readyState === 3) return;
    this.readyState = 2;
    this.child.kill("SIGTERM");
  }

  /** Explicitly wait for owned app-server exit. Background terminal resources need separate lifecycle management. */
  stop(): Promise<void> {
    if (this.stopping) return this.stopping;
    this.stopping = this.stopOwned().catch((error) => {
      this.stopping = undefined;
      throw error;
    });
    return this.stopping;
  }

  private async stopOwned(): Promise<void> {
    if (this.readyState === 3) return;
    this.close();
    if (await this.waitForExit(3000)) return;
    if (!this.child.kill("SIGKILL") && this.readyState !== 3)
      throw new Error("Could not signal owned Codex process; stop is unconfirmed");
    if (!(await this.waitForExit(3000))) throw new Error("Timed out confirming owned Codex process exit");
  }

  private async waitForExit(timeoutMs: number): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        this.exited.then(() => true),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
