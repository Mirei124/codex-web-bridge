import type { Query } from "@anthropic-ai/claude-agent-sdk";
import { EngineFailure, type NativeSkill } from "@cwb/runtime-core";
export async function assertClaudeSkillsReady(handle: Query, selected: readonly NativeSkill[]): Promise<void> {
  if (!selected.length) return;
  const commands = await handle.supportedCommands();
  for (const item of selected)
    if (!commands.some((command) => command.name === item.pluginName + ":" + item.name && command.builtin !== true))
      throw new EngineFailure("选中的 Skill 未被原生引擎正确加载，尚未提交模型回合。");
}
