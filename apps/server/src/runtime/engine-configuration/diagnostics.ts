import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveClaudeExecutable } from "@cwb/claude-runtime";
import { resolveCodexExecutable } from "@cwb/codex-runtime";
import {
  EngineOutcomeUnknown,
  AuxiliaryIsolationRefused,
  type EngineDiagnosticCommand,
  type EngineDiagnostics,
  type EngineExecution,
  type EngineModelCheck,
  type EngineProgram,
  type EngineProgramStatus,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { nativeModelCheck } from "../title-engine.js";
import type { EngineConfigurationService } from "./service.js";
import { EngineConfigurationError } from "./types.js";

const engines = ["codex", "claude"] as const;
const resolvers = { codex: resolveCodexExecutable, claude: resolveClaudeExecutable };
type Paths = Partial<Record<EngineProgram, string>>;
const now = () => new Date().toISOString();

async function cliVersion(path: string): Promise<string> {
  if (!(await stat(path)).isFile()) throw Error("Invalid executable type");
  await access(path, constants.X_OK);
  const directory = await mkdtemp(join(tmpdir(), "cwb-cli-check-"));
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(path, ["--version"], {
        cwd: directory,
        env: { PATH: process.env.PATH, HOME: directory, LANG: "C.UTF-8" },
        detached: true,
        stdio: ["ignore", "pipe", "ignore"],
      });
      let output = "",
        stopped = false;
      const killGroup = () => {
        if (child.pid) {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ESRCH") reject(error);
          }
        }
      };
      const stop = () => {
        if (stopped) return;
        stopped = true;
        killGroup();
      };
      const timer = setTimeout(stop, 3000);
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        if (stopped) return;
        output += chunk;
        if (output.length > 4096) stop();
      });
      child.once("error", reject);
      child.once("close", (code) => {
        clearTimeout(timer);
        killGroup();
        const version = /\b\d{1,6}\.\d{1,6}\.\d{1,6}(?:[-+][A-Za-z0-9.-]{1,40})?\b/.exec(output)?.[0];
        if (code !== 0 || !version || stopped) reject(Error("CLI version could not be confirmed"));
        else resolve(version);
      });
    });
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

/** Device-local diagnostics. Version probes and provider requests are independent. */
export class EngineDiagnosticService {
  private saved: Paths;
  private preferred: Paths;
  private active: Paths;
  private programs: Record<EngineProgram, EngineProgramStatus>;
  private probe?: Promise<EngineDiagnostics>;
  private check?: {
    handle: EngineExecution;
    done: Promise<void>;
    stopped: boolean;
    configuration: { id: string; revision: number };
  };
  private sealed = false;

  constructor(
    private readonly store: RuntimeStorage,
    private readonly configs: EngineConfigurationService,
    startup: Paths,
    explicit: readonly EngineProgram[],
    private readonly changed: (engine: EngineProgram, path: string | undefined) => void,
    private readonly assertWritable: () => void,
    private readonly modelCheck = nativeModelCheck,
    private readonly timeoutMs = 20_000,
    private readonly releasedConfiguration: () => void = () => {},
  ) {
    this.saved = store.engineProgramPaths();
    this.preferred = { ...this.saved };
    for (const engine of explicit) this.preferred[engine] = startup[engine];
    this.active = { ...startup, ...this.preferred };
    this.programs = {
      codex: this.initial("codex"),
      claude: this.initial("claude"),
    };
    for (const check of store.engineModelChecks())
      if (check.status === "running") store.saveEngineModelCheck({ ...check, status: "unknown", finishedAt: now() });
  }
  private initial(engine: EngineProgram): EngineProgramStatus {
    const path = this.active[engine];
    return { engine, path, available: !!path && process.platform !== "win32" };
  }
  executable(engine: EngineProgram) {
    return process.platform === "win32" ? undefined : this.active[engine];
  }
  activeConfiguration() {
    return this.check?.configuration;
  }
  read(): EngineDiagnostics {
    return { programs: engines.map((engine) => this.programs[engine]), modelChecks: this.store.engineModelChecks() };
  }
  async inspectStartup() {
    if (process.platform === "win32") return;
    await Promise.all(
      engines.map(async (engine) => {
        const path = this.executable(engine);
        const actual = path ? await resolvers[engine](path).catch(() => undefined) : undefined;
        const version = actual ? await cliVersion(actual).catch(() => undefined) : undefined;
        this.programs[engine] = { engine, path: actual ?? path, available: !!version, version, checkedAt: now() };
        this.active[engine] = version ? actual : undefined;
        this.changed(engine, this.active[engine]);
      }),
    );
  }
  async run(input: EngineDiagnosticCommand): Promise<EngineDiagnostics> {
    this.assertWritable();
    if (this.sealed) throw new EngineConfigurationError("执行设备正在退出。", 409);
    if (input.kind === "model") {
      this.startModel(input);
      return this.read();
    }
    if (this.probe) throw new EngineConfigurationError("已有 CLI 检测正在进行。", 409);
    this.probe = this.runProgram(input).finally(() => (this.probe = undefined));
    return this.probe;
  }
  private async runProgram({ engine, path }: Extract<EngineDiagnosticCommand, { kind: "program" }>) {
    if (process.platform === "win32") throw new EngineConfigurationError("当前平台未支持 CLI 诊断。", 409);
    const requested = path ?? this.preferred[engine];
    let status: EngineProgramStatus;
    try {
      const selected = await resolvers[engine](requested);
      status = { engine, path: selected, version: await cliVersion(selected), available: true, checkedAt: now() };
    } catch {
      if (path !== undefined)
        throw new EngineConfigurationError("未确认该绝对路径的程序版本，原生效程序路径已保留。", 422);
      status = { engine, path: requested, available: false, checkedAt: now() };
    }
    this.assertWritable();
    if (path !== undefined) {
      const saved = { ...this.saved, [engine]: status.path };
      this.store.saveEngineProgramPaths(saved);
      this.saved = saved;
      this.preferred[engine] = status.path;
    }
    this.programs[engine] = status;
    this.active[engine] = status.available ? status.path : undefined;
    this.changed(engine, this.active[engine]);
    return this.read();
  }
  private startModel(input: Extract<EngineDiagnosticCommand, { kind: "model" }>) {
    const original = this.store.engineModelCheck(input.requestId);
    if (original) {
      if (original.configurationId !== input.configurationId || original.revision !== input.expectedRevision)
        throw new EngineConfigurationError("此测试请求已属于其他配置修订。", 409);
      return;
    }
    if (this.check) throw new EngineConfigurationError("设备已有正在测试或待收尾的模型请求。", 409);
    const summary = this.configs.list().find(({ id }) => id === input.configurationId);
    if (!summary || summary.revision !== input.expectedRevision)
      throw new EngineConfigurationError("配置已变化，请重新读取当前修订后测试。", 409);
    const executable = this.executable(summary.engine);
    if (!executable || summary.needsReimport)
      throw new EngineConfigurationError("请确认程序和当前配置的认证可用后测试。", 409);
    const profile = this.configs.store.resolve(summary.id, summary.revision);
    const row = {
      requestId: input.requestId,
      configurationId: summary.id,
      revision: summary.revision,
      startedAt: now(),
      status: "running" as const,
    };
    this.store.saveEngineModelCheck(row);
    let lifecycleUnknown = false;
    let handle: EngineExecution;
    try {
      handle = this.modelCheck(executable, profile, this.configs.store.secretValues(), () => {
        lifecycleUnknown = true;
      });
    } catch (error) {
      this.store.saveEngineModelCheck({
        ...row,
        status: "failed",
        finishedAt: now(),
        ...(error instanceof AuxiliaryIsolationRefused ? { reason: "auxiliary-isolation-refused" } : {}),
      });
      return;
    }
    const check = {
      handle,
      stopped: false,
      done: Promise.resolve(),
      configuration: { id: summary.id, revision: summary.revision },
    };
    this.check = check;
    check.done = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let isolationRefused = false;
      const completion = handle.completion.then(
        (result) =>
          result.cancelled ? ("unknown" as const) : result.output?.trim() ? ("passed" as const) : ("failed" as const),
        (error: unknown) => {
          isolationRefused = error instanceof AuxiliaryIsolationRefused;
          return error instanceof EngineOutcomeUnknown ? ("unknown" as const) : ("failed" as const);
        },
      );
      const deadline = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), this.timeoutMs);
      });
      let result = await Promise.race([completion, deadline]);
      clearTimeout(timer);
      if (result === "timeout" || lifecycleUnknown) {
        result = "unknown";
        try {
          await handle.cancel();
          check.stopped = true;
        } catch {
          /* Retain ownership for shutdown. */
        }
      } else check.stopped = true;
      this.store.saveEngineModelCheck({
        ...row,
        status: result,
        finishedAt: now(),
        ...(result === "failed" && isolationRefused ? { reason: "auxiliary-isolation-refused" } : {}),
      });
      if (check.stopped) {
        this.check = undefined;
        this.releasedConfiguration();
      }
    })();
    void check.done.catch(() => {});
  }
  async close() {
    this.sealed = true;
    await this.probe?.catch(() => {});
    const check = this.check;
    if (!check) return;
    if (!check.stopped) await check.handle.cancel();
    await check.done;
    this.check = undefined;
    this.releasedConfiguration();
  }
}
