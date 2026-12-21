import {
  EngineFailure,
  inheritedExecutionPreferences,
  validExecutionPreferences,
  type Conversation,
  type EffectiveExecutionPreferences,
  type RuntimeEventEnvelope,
  type StoredExecution,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { EngineConfigurationError, type EngineConfiguration } from "../engine-configuration/types.js";
const concreteEfforts = new Set(["none", "minimal", "low", "medium", "high", "xhigh"]);
function validEffective(value: EffectiveExecutionPreferences) {
  if (
    Object.keys(value).sort().join(",") !== "model,preferencesRevision,reasoningEffort" ||
    !Number.isSafeInteger(value.preferencesRevision) ||
    value.preferencesRevision < 0 ||
    value.model === null ||
    !validExecutionPreferences({ model: value.model, reasoningEffort: value.reasoningEffort })
  )
    throw new EngineConfigurationError("执行的有效模型/推理快照无效，尚未启动原生执行。", 422);
}
/** Only the first durable start can inherit mutable conversation/profile choices. */
export function freezeEffectivePreferences(
  profile: EngineConfiguration,
  execution: StoredExecution,
  conversation: Conversation,
  agentPreferences = inheritedExecutionPreferences(),
): EffectiveExecutionPreferences {
  if (execution.effectivePreferences) {
    if (!execution.configuration) throw new EngineConfigurationError("执行的配置引用与有效快照不完整。", 422);
    validEffective(execution.effectivePreferences);
    return execution.effectivePreferences;
  }
  if (execution.configuration)
    throw new EngineConfigurationError("已开始执行缺少有效选项快照，请核对；不会推测新设置或重放。", 422);
  if (
    !validExecutionPreferences({ model: agentPreferences.model, reasoningEffort: agentPreferences.reasoningEffort }) ||
    (profile.engine === "claude" && agentPreferences.reasoningEffort !== null)
  )
    throw new EngineConfigurationError("Agent 模型/推理设置无效。", 422);
  const preferences = conversation.executionPreferences ?? inheritedExecutionPreferences();
  if (
    !validExecutionPreferences({ model: preferences.model, reasoningEffort: preferences.reasoningEffort }) ||
    !Number.isSafeInteger(preferences.revision) ||
    preferences.revision < 0
  )
    throw new EngineConfigurationError("会话模型/推理设置无效。", 422);
  if (profile.engine === "claude" && preferences.reasoningEffort !== null)
    throw new EngineConfigurationError("Claude 推理等级尚未验证，当前仅支持会话模型设置。", 422);
  const effective: EffectiveExecutionPreferences = {
    preferencesRevision: preferences.revision,
    model: preferences.model ?? agentPreferences.model ?? profile.model,
    reasoningEffort:
      profile.engine === "claude"
        ? null
        : (preferences.reasoningEffort ??
          agentPreferences.reasoningEffort ??
          profile.reasoningEffort ??
          "engine-default"),
  };
  validEffective(effective);
  return effective;
}
/** The owned profile/reference/authentication never changes; this is an execution-local view. */
export function effectiveConfiguration(profile: EngineConfiguration, execution: StoredExecution): EngineConfiguration {
  const effective = execution.effectivePreferences;
  if (!effective) return profile; // Read-only diagnostics may inspect historical records; starting requires freeze above.
  validEffective(effective);
  if (profile.engine === "claude") {
    if (effective.reasoningEffort !== null || execution.resolvedReasoningEffort !== undefined)
      throw new EngineConfigurationError("Claude 执行包含不受支持的推理选项。", 422);
    return { ...profile, model: effective.model };
  }
  if (
    !effective.reasoningEffort ||
    (effective.reasoningEffort !== "engine-default" && !concreteEfforts.has(effective.reasoningEffort))
  )
    throw new EngineConfigurationError("Codex 执行推理策略无效。", 422);
  const resolved = execution.resolvedReasoningEffort;
  if (
    resolved &&
    (!concreteEfforts.has(resolved) ||
      (effective.reasoningEffort !== "engine-default" && effective.reasoningEffort !== resolved))
  )
    throw new EngineConfigurationError("执行的已解析推理档位与冻结策略不一致。", 422);
  const { reasoningEffort: _inherited, ...base } = profile;
  const reasoningEffort =
    resolved ?? (effective.reasoningEffort === "engine-default" ? undefined : effective.reasoningEffort);
  return { ...base, model: effective.model, ...(reasoningEffort ? { reasoningEffort } : {}) };
}
/** Awaited by the adapter before even creating/resuming the first native thread/turn. */
export function persistResolvedExecutionEffort(
  store: RuntimeStorage,
  publish: (work: () => RuntimeEventEnvelope) => void,
  id: string,
  effort: string,
) {
  const current = store.execution(id);
  if (!current?.configuration || !current.effectivePreferences || !concreteEfforts.has(effort))
    throw new EngineFailure("执行缺少有效推理快照，尚未提交新回合。");
  const selected = current.effectivePreferences.reasoningEffort;
  if (
    selected === null ||
    (selected !== "engine-default" && selected !== effort) ||
    (current.resolvedReasoningEffort && current.resolvedReasoningEffort !== effort)
  )
    throw new EngineFailure("执行的已冻结推理档位不匹配，尚未提交新回合。");
  if (!current.resolvedReasoningEffort)
    publish(() => store.saveExecution({ ...current, resolvedReasoningEffort: effort }));
}
