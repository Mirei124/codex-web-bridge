import { createHash, randomUUID } from "node:crypto";
import { selectRuntimeDirectory } from "../directories.js";
import {
  nativeCommandNames,
  NativeSkillUnavailable,
  parseNativeCommand,
  nativePreferenceName,
  nativeReasoningEffort,
  nativeClaudePermission,
  type NativeCommandName,
  type NativeClaudePermission,
  type NativeModelPreferences,
  type NativeSessionCacheTarget,
  type NativeSlashCommand,
} from "@cwb/runtime-core";
import { CodexNativeWriterBusy } from "@cwb/codex-runtime";
import type { NativeSessionLedger } from "@cwb/storage/runtime";
import type { NativeExecutionControl } from "./control.js";
import type { NativeHistoryService } from "./history.js";
import type { NativeSessionService } from "./service.js";
import { NativeEndpointChanged, type NativeSessionPreferences } from "./preferences.js";
import { RuntimeServiceError } from "../service-errors.js";

type Request = NativeSessionCacheTarget & {
  requestId: string;
  revision: number;
  command: NativeSlashCommand;
  confirmDangerous?: true;
  acknowledgeRisk?: true;
  active?: { requestId: string; nativeTurnId: string };
  nextTurn?: { preferences?: NativeModelPreferences; permissionMode?: NativeClaudePermission };
};
type Capability = { name: NativeCommandName; via: "native" | "cli" };
type PendingRefresh = {
  associationId: string;
  revision: number;
  fingerprint: string;
  expires: number;
};
const conflict = (message: string) => new RuntimeServiceError(message, 409);
const bad = (message: string) => new RuntimeServiceError(message, 400);
const cli = (reason: string) => ({ state: "cli" as const, reason });

export class NativeCommands {
  private readonly confirmations = new Map<string, PendingRefresh>();
  private readonly compacting = new Map<string, { fingerprint: string; result: Promise<CompactReceipt> }>();

  constructor(
    private readonly options: {
      links: NativeSessionService;
      control: NativeExecutionControl;
      preferences: NativeSessionPreferences;
      history: NativeHistoryService;
      ledger: NativeSessionLedger;
      write<T>(operation: () => T): T;
    },
  ) {}

  /** Suggestions never launch a CLI or read a new tool catalogue. */
  describe(target: NativeSessionCacheTarget) {
    const link = this.options.links.read(target.source, target.associationId);
    const commands: Capability[] = nativeCommandNames.map((name) => ({
      name,
      via: link.engine === "claude" && name === "compact" ? "cli" : "native",
    }));
    return { revision: link.revision, commands, skills: this.options.history.cachedSkills(target) ?? [] };
  }

  async resolveInput(target: NativeSessionCacheTarget, text: string) {
    this.options.links.read(target.source, target.associationId);
    if (typeof text !== "string" || text.length > 1_000_000) throw bad("原生命令草稿无效。");
    if (!/^\/[A-Za-z0-9][A-Za-z0-9_:-]{0,99}(?=[ \t\r\n]|$)/.test(text)) return parseNativeCommand(text);
    return parseNativeCommand(text, (await this.options.history.skills(target)) ?? []);
  }

  async execute(input: Request) {
    const link = this.verify(input);
    const { command } = input;
    switch (command.type) {
      case "status":
        return {
          state: "status" as const,
          settings: this.options.preferences.read(input),
          execution: this.options.control.commandStatus(input),
        };
      case "mcp":
        if (link.engine === "codex")
          return {
            state: "mcp" as const,
            servers: await this.options.history.codexMcp(input),
            observed: "configuration" as const,
          };
        {
          const pending = this.options.control.claudeMcp(input);
          return pending
            ? {
                state: "mcp" as const,
                servers: await pending.catch(() => {
                  throw conflict("无法读取当前原生 Claude MCP 状态。");
                }),
                observed: "running" as const,
              }
            : cli("当前没有已启动的原生 Claude 进程，可在原设备 CLI 查看 MCP 状态。");
        }
      case "skills": {
        const skills = await this.options.history.skills(input);
        return skills
          ? { state: "skills" as const, skills }
          : cli("当前没有可核实的 Claude Skill 清单，可先运行一轮或在原设备 CLI 查看。");
      }
      case "skill": {
        if (typeof command.args !== "string" || command.args.length > 100000 || /[\r\n\0]/.test(command.args))
          throw bad("原生 Skill 参数无效。");
        if (typeof command.skillId !== "string" || !/^[a-f0-9]{64}$/.test(command.skillId))
          throw bad("原生 Skill 标识无效。");
        {
          const send = {
            source: input.source,
            associationId: input.associationId,
            requestId: input.requestId,
            input: command.args,
            skillId: command.skillId,
            acknowledgeRisk: input.acknowledgeRisk,
            preferences: input.nextTurn?.preferences,
            permissionMode: input.nextTurn?.permissionMode,
            confirmDangerous: input.confirmDangerous,
          };
          const previous = this.options.control.replayQueued(send);
          if (previous) return { state: "queued" as const, receipt: previous };
          if (this.options.ledger.archiveScope(link.id)) throw conflict("会话已归档，请先恢复。");
          try {
            await this.options.history.resolveSkill(input, command.skillId);
          } catch (error) {
            if (error instanceof NativeSkillUnavailable) throw conflict(error.message);
            throw error;
          }
          this.verify(input);
          return { state: "queued" as const, receipt: this.options.control.enqueue(send) };
        }
      }
      case "model":
        if (command.choice && this.options.ledger.archiveScope(link.id)) throw conflict("会话已归档，请先恢复。");
        if (!command.choice) return { state: "model" as const, settings: this.options.preferences.read(input) };
        {
          const { model, effort, provider } = command.choice;
          if (provider !== undefined) throw bad("不能在此命令中更换原生 Provider。");
          if (
            (model === undefined && effort === undefined) ||
            (model !== undefined && !nativePreferenceName(model)) ||
            (effort !== undefined && !nativeReasoningEffort(link.engine, effort))
          )
            throw bad("原生模型或推理档位无效。");
          return link.engine === "codex"
            ? this.options.preferences.updateCodex({ ...input, change: { model, effort } })
            : { state: "prepare-next" as const, ...this.prepareScope(input), preferences: { model, effort } };
        }
      case "permission":
        if (command.choice && this.options.ledger.archiveScope(link.id)) throw conflict("会话已归档，请先恢复。");
        if (!command.choice)
          return {
            state: "permission" as const,
            settings: this.options.preferences.read(input),
            activeMode: this.options.control.commandStatus(input).actualPermission,
          };
        if (link.engine !== command.choice.kind) throw bad("所选权限不适用于此原生引擎。");
        if (command.choice.kind === "codex") {
          const change =
            "sandbox" in command.choice
              ? { sandbox: command.choice.sandbox }
              : { approvalPolicy: command.choice.approvalPolicy };
          if (change.sandbox === "dangerFullAccess" && input.confirmDangerous !== true)
            return { state: "confirm-dangerous" as const };
          return this.options.preferences.updateCodex({ ...input, change });
        }
        {
          const mode = nativeClaudePermission(command.choice.mode);
          if (!mode) throw bad("原生 Claude 权限模式无效。");
          if (mode === "bypassPermissions" && input.confirmDangerous !== true)
            return { state: "confirm-dangerous" as const };
          return input.active
            ? this.options.control.setClaudePermission({
                source: input.source,
                associationId: input.associationId,
                requestId: input.active.requestId,
                nativeTurnId: input.active.nativeTurnId,
                mode,
                confirmDangerous: input.confirmDangerous,
              })
            : {
                state: "prepare-next" as const,
                ...this.prepareScope(input),
                permissionMode: mode,
                ...(mode === "bypassPermissions" ? { confirmDangerous: true as const } : {}),
              };
        }
      case "refresh":
        return this.refresh(input, command.confirmation);
      case "compact":
        return link.engine === "codex" ? this.compact(input) : cli("请在原设备 Claude CLI 中执行 /compact。");
      default:
        throw bad("未知的原生控制命令。");
    }
  }

  release(associationId: string) {
    for (const [token, pending] of this.confirmations)
      if (pending.associationId === associationId) this.confirmations.delete(token);
  }

  private verify({ source, associationId, requestId, revision }: Request) {
    if (typeof requestId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(requestId)) throw bad("原生控制请求标识无效。");
    const link = this.options.links.read(source, associationId);
    if (link.revision !== revision) throw conflict("原生关联已改变，请重新读取。");
    return link;
  }

  private prepareScope({ source, associationId, revision }: Request) {
    return { target: { source, associationId }, revision };
  }

  private async refresh(input: Request, confirmation?: string) {
    if (confirmation !== undefined) {
      const saved = this.confirmations.get(confirmation);
      if (
        !saved ||
        saved.associationId !== input.associationId ||
        saved.revision !== input.revision ||
        saved.expires < Date.now()
      )
        throw conflict("原生来源确认已失效，请重新刷新。");
      this.confirmations.delete(confirmation);
      return {
        state: "refreshed" as const,
        settings: await this.options.preferences.refresh(input, saved.fingerprint),
      };
    }
    const candidate = await this.options.preferences.inspectRefresh(input);
    this.verify(input);
    if (!candidate.changedSource)
      return {
        state: "refreshed" as const,
        settings: await this.options.preferences.refresh(input, candidate.fingerprint),
      };
    if (this.confirmations.size >= 64) this.confirmations.delete(this.confirmations.keys().next().value!);
    const token = randomUUID();
    this.confirmations.set(token, {
      associationId: input.associationId,
      revision: input.revision,
      fingerprint: candidate.fingerprint,
      expires: Date.now() + 5 * 60 * 1000,
    });
    return { state: "confirm-source" as const, confirmation: token, defaults: candidate.defaults };
  }

  private compact(input: Request): Promise<CompactReceipt> {
    const fingerprint = createHash("sha256")
      .update(JSON.stringify(["native-compact", input.associationId, input.revision]))
      .digest("hex");
    const existing = this.compacting.get(input.requestId);
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw conflict("原生命令请求 ID 已用于其他操作。");
      return existing.result;
    }
    const previous = this.options.ledger.executionRequest(input.requestId);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw conflict("原生命令请求 ID 已用于其他操作。");
      return Promise.resolve({
        state: previous.state === "queued" || previous.state === "active" ? "unknown" : previous.state,
        ...(previous.nativeTurnId ? { nativeTurnId: previous.nativeTurnId } : {}),
      });
    }
    if (this.options.ledger.archiveScope(input.associationId)) throw conflict("会话已归档，请先恢复。");
    const result = this.options.control
      .exclusiveIdle(input, async (signal): Promise<CompactReceipt> => {
        const verify = async () => {
          if (signal.aborted) throw conflict("原生命令已取消。");
          const current = this.verify(input);
          if ((await selectRuntimeDirectory(current.cwd)).path !== current.cwd)
            throw conflict("原生会话的工作目录已改变。");
          await this.options.preferences.verifySource(input);
          this.verify(input);
        };
        await verify(); // Opening an owned process is unnecessary if current source consent is missing.
        let reserved = false;
        let value: CompactReceipt;
        try {
          value = await this.options.history.compactCodex(
            input,
            async () => {
              await verify();
              this.options.write(() =>
                this.options.ledger.addExecutionRequest({
                  requestId: input.requestId,
                  associationId: input.associationId,
                  fingerprint,
                  engine: "codex",
                  state: "active",
                }),
              );
              reserved = true;
            },
            signal,
          );
        } catch (error) {
          if (error instanceof NativeEndpointChanged || error instanceof RuntimeServiceError) throw error;
          value = { state: error instanceof CodexNativeWriterBusy ? "read-only" : reserved ? "unknown" : "failed" };
        }
        if (reserved) {
          this.options.control.completeCommand(input, value);
          if (value.state === "completed") await this.options.control.read(input).catch(() => {});
        }
        return value;
      })
      .finally(() => this.compacting.delete(input.requestId));
    this.compacting.set(input.requestId, { fingerprint, result });
    return result;
  }
}
type CompactReceipt = { state: "completed" | "failed" | "unknown" | "read-only" | "cancelled"; nativeTurnId?: string };
