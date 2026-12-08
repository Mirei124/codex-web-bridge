import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { lstatSync, mkdirSync, realpathSync, statSync } from "node:fs";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import type { Agent, WorkbenchPreferences, WorkbenchPreferencesUpdate } from "@cwb/runtime-core";
import { RuntimeServiceError } from "./service-errors.js";

export class WorkbenchSettings {
  constructor(
    private readonly store: RuntimeStorage,
    private readonly dataDirectory: string,
    private readonly agent: (id: string) => Agent | undefined,
    private readonly engineAvailable: (engine: string) => boolean,
  ) {}
  read(): WorkbenchPreferences {
    const existing = this.store.workbenchPreferences();
    if (existing) return existing;
    // Only the application's own child is created; never follow a pre-existing workspace symlink.
    const parent = realpathSync(this.dataDirectory);
    const workspace = join(parent, "workspace");
    try {
      mkdirSync(workspace, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const info = lstatSync(workspace);
    if (!info.isDirectory() || info.isSymbolicLink() || (process.getuid && info.uid !== process.getuid()))
      throw new RuntimeServiceError("应用默认工作目录不可用，请检查其归属和目录类型", 409);
    const value = { revision: 0, defaultAgentId: null, defaultCwd: workspace, onboardingHandled: false };
    this.store.saveWorkbenchPreferences(value);
    return value;
  }
  update(input: WorkbenchPreferencesUpdate): WorkbenchPreferences {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some(
        (key) => !["expectedRevision", "defaultAgentId", "defaultCwd", "onboardingHandled"].includes(key),
      ) ||
      !Number.isSafeInteger(input.expectedRevision) ||
      input.expectedRevision < 0 ||
      (input.defaultAgentId !== null &&
        (typeof input.defaultAgentId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(input.defaultAgentId))) ||
      typeof input.defaultCwd !== "string" ||
      typeof input.onboardingHandled !== "boolean"
    )
      throw new RuntimeServiceError("默认设置参数无效", 400);
    const current = this.read();
    if (current.revision !== input.expectedRevision) throw new RuntimeServiceError("默认设置已更新，请读取后比较", 409);
    if (input.defaultAgentId !== null) {
      const selected = this.agent(input.defaultAgentId);
      if (!selected || selected.archived || !this.engineAvailable(selected.engine))
        throw new RuntimeServiceError("默认 Agent 不存在或执行引擎不可用", 409);
    }
    if (!isAbsolute(input.defaultCwd) || input.defaultCwd.length > 4096 || /[\0\r\n]/.test(input.defaultCwd))
      throw new RuntimeServiceError("默认工作目录必须是执行设备上的绝对目录", 400);
    let cwd: string;
    try {
      cwd = realpathSync(input.defaultCwd);
      if (!statSync(cwd).isDirectory()) throw Error();
    } catch {
      throw new RuntimeServiceError("默认工作目录不存在或不可访问", 400);
    }
    const value = {
      revision: current.revision + 1,
      defaultAgentId: input.defaultAgentId,
      defaultCwd: cwd,
      onboardingHandled: input.onboardingHandled,
    };
    this.store.saveWorkbenchPreferences(value);
    return value;
  }
}
export function nativeConfigurationDefaults() {
  const home = homedir();
  return {
    codexConfig: resolve(home, ".codex/config.toml"),
    codexAuth: resolve(home, ".codex/auth.json"),
    claudeConfig: resolve(home, ".claude/settings.json"),
  };
}
