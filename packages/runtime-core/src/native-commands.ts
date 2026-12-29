import { EngineFailure } from "./contracts.js";
import {
  nativeClaudePermission,
  nativeCodexApproval,
  nativePreferenceName,
  nativeReasoningEffort,
  type NativeClaudePermission,
  type NativeCodexApproval,
  type NativeModelPreferences,
} from "./native-sessions.js";

export class NativeSkillUnavailable extends EngineFailure {
  constructor() {
    super("原生 Skill 已改变、失效或无法明确选择，请重新读取或在 CLI 中调用。");
  }
}

export const nativeCommandNames = ["permission", "model", "compact", "status", "mcp", "skills", "refresh"] as const;
export type NativeCommandName = (typeof nativeCommandNames)[number];

type PermissionChoice =
  | { kind: "claude"; mode: NativeClaudePermission }
  | { kind: "codex"; approvalPolicy: NativeCodexApproval }
  | { kind: "codex"; sandbox: "readOnly" | "workspaceWrite" | "dangerFullAccess" };

export type NativeSlashCommand =
  | { type: "permission"; choice?: PermissionChoice }
  | { type: "model"; choice?: NativeModelPreferences }
  | { type: "refresh"; confirmation?: string }
  | { type: "status" | "compact" | "mcp" | "skills" }
  | { type: "skill"; skillId: string; args: string };

export interface NativeSkillChoice {
  readonly id: string;
  readonly name: string;
  readonly via?: "native" | "cli";
  readonly scope?: string;
}

export type NativeCommandParseResult =
  | { kind: "message" }
  | { kind: "control"; command: Exclude<NativeSlashCommand, { type: "skill" }> }
  | { kind: "invalid"; name: NativeCommandName }
  | { kind: "skill"; skillId: string; args: string }
  | {
      kind: "choice";
      name: string;
      args: string;
      entries: readonly (
        { type: "control"; name: NativeCommandName } | { type: "skill"; skillId: string; name: string }
      )[];
    };

export function nativeCommandName(value: string): value is NativeCommandName {
  return (nativeCommandNames as readonly string[]).includes(value);
}

function permission(value: string): PermissionChoice | undefined {
  const modes = {
    "read-only": "readOnly",
    "workspace-write": "workspaceWrite",
    "full-access": "dangerFullAccess",
  } as const;
  const sandbox = Object.hasOwn(modes, value) ? modes[value as keyof typeof modes] : undefined;
  if (sandbox) return { kind: "codex", sandbox };
  const approvalPolicy = nativeCodexApproval(value);
  if (approvalPolicy) return { kind: "codex", approvalPolicy };
  const mode = nativeClaudePermission(value);
  if (mode) return { kind: "claude", mode };
}

function control(name: NativeCommandName, args: string): NativeCommandParseResult {
  const invalid = { kind: "invalid", name } as const;
  if (/\r|\n/.test(args)) return invalid;
  if (!args) return { kind: "control", command: { type: name } };
  if (name === "permission") {
    const choice = permission(args);
    return choice ? { kind: "control", command: { type: name, choice } } : invalid;
  }
  if (name === "model") {
    const [model, effort, ...extra] = args.split(/[ \t]+/);
    if (
      !nativePreferenceName(model) ||
      extra.length ||
      (effort !== undefined && !nativeReasoningEffort("codex", effort) && !nativeReasoningEffort("claude", effort))
    )
      return invalid;
    return { kind: "control", command: { type: name, choice: { model, ...(effort ? { effort } : {}) } } };
  }
  return invalid;
}

/** Looking at text never executes anything. An exact collision requires an explicit intent. */
export function parseNativeCommand(text: string, skills: readonly NativeSkillChoice[] = []): NativeCommandParseResult {
  const match = /^\/([A-Za-z0-9][A-Za-z0-9_:-]{0,99})(?=[ \t\r\n]|$)/.exec(text);
  if (!match) return { kind: "message" };
  const token = match[1]!;
  const name = token.toLowerCase();
  const builtin = nativeCommandName(name);
  const matches = skills.filter((skill) => skill.name === token);
  const args = text
    .slice(match[0].length)
    .replace(/^[ \t]+/, "")
    .replace(/[ \t]+$/, "");
  if (matches.length > 1 || (builtin && matches.length)) {
    return {
      kind: "choice",
      name,
      args,
      entries: [
        ...(builtin ? [{ type: "control" as const, name }] : []),
        ...matches.map((skill) => ({ type: "skill" as const, skillId: skill.id, name: skill.name })),
      ],
    };
  }
  if (matches[0]) return { kind: "skill", skillId: matches[0].id, args };
  if (!builtin) return { kind: "message" };
  return control(name, args);
}
