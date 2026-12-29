import { nativePreferenceName } from "@cwb/runtime-core";

export interface ClaudeSkillCandidate {
  readonly name: string;
  readonly scope: string;
}

/** Installed SDK entries carry builtin/source even where older declarations omit these fields. */
export function listClaudeNativeSkills(commands: readonly unknown[]): ClaudeSkillCandidate[] {
  return commands.flatMap((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const command = value as Record<string, unknown>;
    const name = nativePreferenceName(command.name);
    const scope = nativePreferenceName(command.source);
    if (!name || !/^[A-Za-z0-9][A-Za-z0-9_:-]{0,99}$/.test(name) || !scope || command.builtin === true) return [];
    return [{ name, scope }];
  });
}
