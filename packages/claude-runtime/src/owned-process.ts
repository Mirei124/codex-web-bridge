import { confirmProcessGroupPermissionRace } from "@cwb/runtime-core";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { SpawnOptions } from "@anthropic-ai/claude-agent-sdk";

/** Owns a POSIX process group; a stop is never acknowledged merely because kill was requested. */
export class OwnedClaudeProcess {
  private child?: ChildProcessWithoutNullStreams;
  private exited?: Promise<void>;
  private closed = false;
  constructor(private readonly timeoutMs = 3000) {}
  spawn = (options: SpawnOptions): ChildProcessWithoutNullStreams => {
    if (this.closed || this.child) throw new Error("Claude process is closed or already started");
    if (process.platform === "win32")
      throw new Error("Confirmed Claude process-tree shutdown is not yet supported on Windows");
    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["pipe", "pipe", "pipe"],
      detached: true,
    });
    this.child = child;
    this.exited = new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      child.once("error", () => resolve());
    });
    // Native stderr may contain credentials; diagnostics use classified/sanitized errors instead.
    child.stderr?.resume();
    return child;
  };
  get pid() {
    return this.child?.pid;
  }
  private groupAlive(): boolean {
    const pid = this.child?.pid;
    if (!pid) return false;
    try {
      process.kill(-pid, 0);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
      throw error;
    }
  }
  private signal(signal: NodeJS.Signals) {
    const pid = this.child?.pid;
    if (!pid) return;
    try {
      process.kill(-pid, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  }
  private async wait(deadline: number): Promise<boolean> {
    while (this.groupAlive()) {
      if (Date.now() >= deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await this.exited;
    return true;
  }
  async stop(): Promise<void> {
    this.closed = true;
    if (!this.child) return;
    const child = this.child;
    let deadline = Date.now() + this.timeoutMs;
    try {
      this.signal("SIGTERM");
      if (await this.wait(deadline)) return;
      deadline = Date.now() + this.timeoutMs;
      this.signal("SIGKILL");
      if (!(await this.wait(deadline)))
        throw new Error("Claude owned process group did not exit; execution remains locked");
    } catch (error) {
      await confirmProcessGroupPermissionRace(
        error,
        () => child.exitCode !== null || child.signalCode !== null,
        () => this.groupAlive(),
        deadline - Date.now(),
      );
    }
  }
}
