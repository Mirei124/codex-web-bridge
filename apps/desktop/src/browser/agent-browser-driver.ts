import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm, access, open } from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";
import { BrowserHostError, commandArgs, type BrowserCommand } from "./commands.js";
import { bounded, type ScopedCdp } from "./scoped-cdp.js";

type Owned = { child: ChildProcess; exited: Promise<void>; done: boolean };
export type BrowserResult =
  | { generation: string; data: unknown; snapshotId?: string; nextGeneration?: string }
  | { generation: string; png: Buffer };
export interface DriverOptions {
  /** Trusted absolute native binary, not a shell script/npm wrapper. Version is pinned below. */
  executable: string;
  timeoutMs?: number;
  outputBytes?: number;
}

/** Mechanical browser operations only. No model task/queue/continuation scheduling. */
export class AgentBrowserDriver {
  private readonly session = `cwb-${randomUUID()}`;
  private readonly owned = new Set<Owned>();
  private daemonPid?: number;
  private daemonStopped = false;
  private bootstrapAttempted = false;
  private directory?: string;
  private configuration?: string;
  private state: "new" | "starting" | "ready" | "fenced" | "closed" = "new";
  private refs = new Set<string>();
  private snapshotId?: string;
  private referenceEpoch = 0;
  private busy = false;
  private operation?: Promise<unknown>;
  private stopping?: Promise<void>;
  private endpoint?: string;
  private readonly timeout: number;
  private readonly limit: number;

  constructor(
    private readonly transport: ScopedCdp,
    private readonly options: DriverOptions,
  ) {
    if (!isAbsolute(options.executable)) throw new BrowserHostError("浏览器 CLI 必须为可信的绝对路径。");
    this.timeout = options.timeoutMs ?? 15000;
    this.limit = options.outputBytes ?? 2 * 1024 * 1024;
    if (
      !Number.isInteger(this.timeout) ||
      this.timeout < 100 ||
      this.timeout > 60000 ||
      !Number.isInteger(this.limit) ||
      this.limit < 1024 ||
      this.limit > 8 * 1024 * 1024
    )
      throw new BrowserHostError("浏览器 CLI 时间或输出限制无效。");
  }

  async start(): Promise<void> {
    if (this.state !== "new") throw new BrowserHostError("浏览器 CLI 不可重复启动。");
    this.state = "starting";
    try {
      const binary = await open(this.options.executable, "r");
      const signature = Buffer.alloc(2);
      try {
        await binary.read(signature, 0, 2, 0);
      } finally {
        await binary.close();
      }
      if (signature.toString() === "#!")
        throw new BrowserHostError("需选择 agent-browser 原生二进制，不能使用启动包装脚本。");
      const version = await this.execute(["--version"]);
      this.assertStarting();
      if (version.trim() !== "agent-browser 0.38.2")
        throw new BrowserHostError("当前仅验证 agent-browser 0.38.2，请使用该版本。");
      this.directory = await mkdtemp(join(tmpdir(), "cwb-browser-"));
      this.assertStarting();
      this.configuration = join(this.directory, "config.json");
      await writeFile(this.configuration, "{}", { mode: 0o600 });
      this.assertStarting();
      this.endpoint = this.transport.endpoint;
      this.bootstrapAttempted = true;
      await this.cli(["connect", this.endpoint]);
      await this.captureDaemon();
      await this.proveDaemon();
      if (this.state !== "starting") throw new BrowserHostError("浏览器启动已被取消。");
      this.transport.activate(this.transport.generation);
      this.state = "ready";
    } catch (error) {
      await this.stop().catch(() => undefined); // start rollback; original failure remains observable
      throw error;
    }
  }

  run(generation: string, command: BrowserCommand): Promise<BrowserResult> {
    this.transport.assertGeneration(generation);
    if (this.state !== "ready" || this.busy) throw new BrowserHostError("浏览器已暂停或正在执行其他操作。");
    const args = commandArgs(command);
    if (
      (command.kind === "click" || command.kind === "fill") &&
      (!this.refs.has(command.ref) || command.snapshotId !== this.snapshotId)
    )
      throw new BrowserHostError("网页引用已失效，请重新读取页面。");
    this.busy = true;
    const operation = this.perform(generation, command, args);
    this.operation = operation;
    return operation.finally(() => {
      this.busy = false;
      if (this.operation === operation) this.operation = undefined;
    });
  }
  invalidateRefs(): void {
    this.refs.clear();
    this.snapshotId = undefined;
    this.referenceEpoch++;
  }
  private assertStarting(): void {
    if (this.state !== "starting") throw new BrowserHostError("浏览器 CLI 启动已被取消。");
  }
  private async perform(generation: string, command: BrowserCommand, args: string[]): Promise<BrowserResult> {
    let dispatched = false;
    try {
      await this.proveDaemon();
      this.transport.assertGeneration(generation);
      if (this.state !== "ready") throw new BrowserHostError("浏览器已暂停。");
      if (command.kind !== "snapshot" && command.kind !== "screenshot") this.invalidateRefs();
      const referenceEpoch = this.referenceEpoch;
      const screenshot = join(this.directory!, `capture-${randomUUID()}.png`);
      try {
        dispatched = true;
        const response =
          command.kind === "fill"
            ? await this.fill(args, command)
            : await this.cli(command.kind === "screenshot" ? ["screenshot", screenshot] : args);
        this.transport.assertGeneration(generation);
        if (command.kind === "screenshot") {
          const png = await readFile(screenshot);
          if (png.length > 8 * 1024 * 1024 || png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a")
            throw new BrowserHostError("网页截图超过限制或格式无效。", "unknown");
          return { generation, png };
        }
        const data = response.data as Record<string, unknown> | undefined;
        if (command.kind === "snapshot") {
          if (referenceEpoch !== this.referenceEpoch) throw new BrowserHostError("页面已发生导航，请重新读取页面。");
          this.invalidateRefs();
          if (data?.refs && typeof data.refs === "object")
            for (const ref of Object.keys(data.refs)) if (/^e[1-9]\d{0,6}$/.test(ref)) this.refs.add(`@${ref}`);
          if (this.refs.size > 10000) throw new BrowserHostError("网页引用数量超过限制。");
          this.snapshotId = randomUUID();
        }
        return { generation, data, ...(command.kind === "snapshot" ? { snapshotId: this.snapshotId } : {}) };
      } finally {
        await rm(screenshot, { force: true });
      }
    } catch (error) {
      this.invalidateRefs();
      // A dispatched mutation is never replayed. Lost responses, revocation and
      // timeouts leave its effect unknown, regardless of what the page now shows.
      if (error instanceof BrowserHostError && !dispatched) throw error;
      if (!dispatched) throw new BrowserHostError("浏览器状态核对失败，本次操作尚未发送。");
      throw new BrowserHostError("浏览器操作未能确认，请检查页面状态后再决定下一步。", "unknown");
    }
  }

  stop(): Promise<void> {
    this.state = this.state === "closed" ? "closed" : "fenced";
    this.invalidateRefs();
    this.transport.fence();
    return (this.stopping ??= this.stopOwned().finally(() => {
      this.stopping = undefined;
    }));
  }
  async close(): Promise<void> {
    if (this.state === "closed") return;
    await this.stop();
    if (this.directory) await rm(this.directory, { recursive: true, force: true });
    this.state = "closed";
  }
  private async stopOwned(): Promise<void> {
    const processes = [...this.owned];
    for (const owned of processes) if (!owned.done) owned.child.kill("SIGTERM");
    try {
      await bounded(Promise.all(processes.map((item) => item.exited)), 2000, "浏览器 CLI 尚未退出。");
    } catch {
      for (const owned of processes) if (!owned.done) owned.child.kill("SIGKILL");
      await bounded(
        Promise.all(processes.map((item) => item.exited)),
        2000,
        "无法确认浏览器 CLI 已停止，浏览器保持封闭。",
      );
    }
    if (this.operation)
      await bounded(
        this.operation.catch(() => undefined),
        2000,
        "浏览器操作尚未收尾。",
      );
    if (this.owned.size) throw new BrowserHostError("浏览器 CLI 停止状态无法确认。", "unknown");
    await this.shutdownDaemon();
  }
  private environment(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    for (const key of ["HOME", "USERPROFILE", "PATH", "SystemRoot", "TEMP", "TMP", "LANG"])
      if (process.env[key]) env[key] = process.env[key];
    if (this.directory) env.AGENT_BROWSER_SOCKET_DIR = this.directory;
    env.AGENT_BROWSER_SESSION = this.session;
    env.AGENT_BROWSER_IDLE_TIMEOUT_MS = "0";
    return env;
  }
  private launch(args: string[], pipeInput: boolean): Owned {
    const child = spawn(this.options.executable, args, {
      cwd: this.directory ?? tmpdir(),
      env: this.environment(),
      stdio: [pipeInput ? "pipe" : "ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let resolve!: () => void;
    const owned: Owned = {
      child,
      done: false,
      exited: new Promise<void>((r) => {
        resolve = r;
      }),
    };
    this.owned.add(owned);
    const finish = () => {
      owned.done = true;
      this.owned.delete(owned);
      resolve();
    };
    child.once("exit", finish);
    child.once("error", finish);
    return owned;
  }
  private async execute(args: string[], input?: string): Promise<string> {
    const owned = this.launch(args, input !== undefined);
    const stdout: Buffer[] = [];
    let bytes = 0;
    const result = new Promise<string>((resolve, reject) => {
      owned.child.once("error", () => reject(new BrowserHostError("无法启动浏览器 CLI。")));
      owned.child.stdout!.on("data", (data) => {
        bytes += data.length;
        if (bytes <= this.limit) stdout.push(data);
        else owned.child.kill("SIGTERM");
      });
      owned.child.stderr!.on("data", (data) => {
        bytes += data.length;
        if (bytes > this.limit) owned.child.kill("SIGTERM");
      });
      owned.child.once(input === undefined ? "exit" : "close", (code) =>
        code === 0 && bytes <= this.limit
          ? resolve(Buffer.concat(stdout).toString("utf8"))
          : reject(new BrowserHostError("浏览器 CLI 操作未能确认。", "unknown")),
      );
      if (input !== undefined) {
        const failInput = () => reject(new BrowserHostError("浏览器 CLI 填写请求传输未确认。", "unknown"));
        const stdin = owned.child.stdin!;
        stdin.on("error", failInput);
        stdin.end(input, "utf8", (error?: Error | null) => {
          if (error) failInput();
        });
      }
    });
    try {
      return await bounded(result, this.timeout, "浏览器 CLI 超时，操作结果尚未确认。");
    } catch (error) {
      if (!owned.done) {
        owned.child.kill("SIGTERM");
        try {
          await bounded(owned.exited, 1000, "浏览器 CLI 尚未退出。");
        } catch {
          owned.child.kill("SIGKILL");
          await bounded(owned.exited, 1000, "浏览器 CLI 停止状态无法确认。");
        }
      }
      throw error;
    }
  }
  private async captureDaemon(): Promise<void> {
    if (this.daemonPid || !this.directory) return;
    let value: string;
    try {
      value = await readFile(join(this.directory, `${this.session}.pid`), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    const pid = Number(value.trim());
    if (!Number.isSafeInteger(pid) || pid < 2) throw new BrowserHostError("浏览器 CLI 进程记录无效。", "unknown");
    this.daemonPid = pid;
  }
  private async proveDaemon(): Promise<void> {
    if (!this.daemonPid || this.daemonStopped || !this.directory) throw new BrowserHostError("浏览器 CLI 已停止。");
    const pid = (await readFile(join(this.directory, `${this.session}.pid`), "utf8")).trim();
    const version = (await readFile(join(this.directory, `${this.session}.version`), "utf8")).trim();
    if (pid !== String(this.daemonPid) || version !== "0.38.2") throw new BrowserHostError("浏览器 CLI 身份不匹配。");
    await access(join(this.directory, `${this.session}.${process.platform === "win32" ? "port" : "sock"}`));
  }
  private async processExited(): Promise<boolean> {
    if (!this.daemonPid) return true;
    try {
      process.kill(this.daemonPid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") return true;
      throw error;
    }
    if (process.platform === "linux") {
      try {
        const stat = await readFile(`/proc/${this.daemonPid}/stat`, "utf8");
        // A zombie has completed execution; it may await its OS parent's reap.
        return stat.slice(stat.lastIndexOf(")") + 2).startsWith("Z ");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return true;
        throw error;
      }
    }
    return false;
  }
  private async shutdownDaemon(): Promise<void> {
    if (this.daemonStopped || !this.directory) return;
    await this.captureDaemon(); // also recover the daemon created by a failed connect
    if (!this.daemonPid) {
      if (this.bootstrapAttempted)
        throw new BrowserHostError("浏览器启动可能尚在收尾，暂不能确认后台进程已退出。", "unknown");
      return;
    }
    if (!(await this.processExited())) {
      // Fixed agent-browser 0.38.2 control protocol; unlike `close` through CLI,
      // this cannot implicitly launch a replacement browser. Upgrade requires revalidation.
      await this.proveDaemon();
      const endpoint =
        process.platform === "win32"
          ? {
              host: "127.0.0.1",
              port: Number((await readFile(join(this.directory, `${this.session}.port`), "utf8")).trim()),
            }
          : { path: join(this.directory, `${this.session}.sock`) };
      if (
        "port" in endpoint &&
        (typeof endpoint.port !== "number" ||
          !Number.isInteger(endpoint.port) ||
          endpoint.port < 1 ||
          endpoint.port > 65535)
      )
        throw new BrowserHostError("浏览器 CLI 控制端口无效。", "unknown");
      await bounded(
        new Promise<void>((resolve, reject) => {
          const socket = createConnection(endpoint);
          let received = "";
          socket.once("connect", () =>
            socket.write(JSON.stringify({ id: "cwb-shutdown", action: "__agent_browser_internal_shutdown" }) + "\n"),
          );
          socket.on("data", (chunk) => {
            received += chunk.toString();
            if (received.length > 16384) {
              socket.destroy();
              reject(new BrowserHostError("浏览器关闭回执过长。", "unknown"));
              return;
            }
            if (!received.includes("\n")) return;
            try {
              const reply = JSON.parse(received.split("\n")[0]!);
              if (reply.id !== "cwb-shutdown" || reply.success !== true) throw Error("rejected");
              resolve();
              socket.end();
            } catch {
              reject(new BrowserHostError("浏览器 CLI 未确认关闭。", "unknown"));
              socket.destroy();
            }
          });
          socket.once("error", reject);
          socket.once("close", () => {
            if (!received.includes("\n")) reject(new BrowserHostError("浏览器关闭回执丢失。", "unknown"));
          });
          socket.setTimeout(2000, () => {
            socket.destroy(new Error("shutdown timeout"));
          });
        }),
        2500,
        "浏览器 CLI 未确认关闭。",
      );
    }
    await bounded(
      (async () => {
        const deadline = Date.now() + 2000;
        while (!(await this.processExited())) {
          if (Date.now() >= deadline) throw new BrowserHostError("浏览器 CLI 进程尚未退出。", "unknown");
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        for (const suffix of ["pid", process.platform === "win32" ? "port" : "sock"]) {
          try {
            await access(join(this.directory!, `${this.session}.${suffix}`));
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
            throw error;
          }
          throw new BrowserHostError("浏览器 CLI 控制入口尚未释放。", "unknown");
        }
      })(),
      2500,
      "无法确认浏览器 CLI 已退出，浏览器保持封闭。",
    );
    this.daemonStopped = true;
  }
  private cliOutput(args: string[], input?: string): Promise<string> {
    if (!this.endpoint || !this.configuration) throw new BrowserHostError("浏览器 CLI 尚未配置。");
    return this.execute(
      ["--config", this.configuration, "--session", this.session, "--cdp", this.endpoint, ...args, "--json"],
      input,
    );
  }
  private async fill(args: string[], { ref, text }: Extract<BrowserCommand, { kind: "fill" }>) {
    // The native batch result echoes the input. Never expose it as a browser result.
    const output = await this.cliOutput(args, JSON.stringify([["fill", ref, text]]));
    try {
      const batch: unknown = JSON.parse(output);
      if (
        Array.isArray(batch) &&
        batch.length === 1 &&
        batch[0]?.success === true &&
        batch[0]?.error === null &&
        batch[0]?.result?.filled === ref
      )
        return { data: { filled: ref } };
    } catch {
      // Parse errors may quote input. Only send the fixed diagnostic below.
    }
    throw new BrowserHostError("浏览器 CLI 回执未能确认，请检查页面状态。", "unknown");
  }
  private async cli(args: string[]): Promise<{ data?: unknown }> {
    const output = await this.cliOutput(args);
    try {
      const response = JSON.parse(output) as { success?: unknown; data?: unknown };
      if (response.success !== true) throw new Error("rejected");
      return response;
    } catch {
      throw new BrowserHostError("浏览器 CLI 回执未能确认，请检查页面状态。", "unknown");
    }
  }
}
