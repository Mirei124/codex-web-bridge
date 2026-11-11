import { isAbsolute } from "node:path";
import type { CodexClient, Json } from "@cwb/codex-client";
import { EngineFailure, type NativeSkill } from "@cwb/runtime-core";

/** Native host discovery remains enabled, with an explicit per-thread path allowlist. */
export async function skillThreadConfiguration(
  client: CodexClient,
  cwd: string,
  selected: readonly NativeSkill[],
): Promise<Json> {
  const paths = new Map(selected.map((skill) => [skill.path, skill]));
  if (paths.size !== selected.length || selected.some((skill) => !isAbsolute(skill.path) || !isAbsolute(skill.root)))
    throw new EngineFailure("应用 Skill 运行路径无效。");
  await client.request("skills/extraRoots/set", { extraRoots: [...new Set(selected.map((skill) => skill.root))] });
  const result = await client.request<{
    data: Array<{ cwd: string; skills: Array<{ name: string; path: string }>; errors?: Array<{ path: string }> }>;
  }>("skills/list", { cwds: [cwd], forceReload: true });
  if (!Array.isArray(result.data) || result.data.length !== 1 || !Array.isArray(result.data[0]?.skills))
    throw new EngineFailure("无法核对原生 Skill 列表，尚未提交模型回合。");
  const catalog = result.data[0]!.skills;
  if (catalog.length > 5000) throw new EngineFailure("原生 Skill 发现数量超过当前核对限制。");
  for (const skill of selected)
    if (
      !catalog.some(
        (item) => item.path === skill.path && [skill.name, skill.pluginName + ":" + skill.name].includes(item.name),
      )
    )
      throw new EngineFailure("选中的 Skill 未被原生引擎正确加载，尚未提交模型回合。");
  if (catalog.some((item) => typeof item.path !== "string" || !isAbsolute(item.path)))
    throw new EngineFailure("原生 Skill 路径无法核对。");
  const entries = Object.fromEntries(
    catalog.map((item) => [item.path, { path: item.path, enabled: paths.has(item.path) }]),
  );
  return { skills: { bundled: { enabled: false }, config: Object.values(entries) } };
}
