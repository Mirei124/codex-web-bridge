import { useEffect, useState, useSyncExternalStore } from "react";
import {
  inheritedExecutionPreferences,
  type Agent,
  type EngineConfigurationSummary,
  type ExecutionPreferences,
} from "@cwb/runtime-core";
import { agentOptionsKey, type ExecutionPreferencesClient } from "./client";

const emptySubscribe = () => () => {};
const emptySnapshot = () => undefined;
const inherited = inheritedExecutionPreferences();

export function useAgentOptions(client: ExecutionPreferencesClient | undefined, agent: Agent | undefined) {
  const key = agent ? agentOptionsKey(agent.id) : undefined;
  const state = useSyncExternalStore(client?.subscribe ?? emptySubscribe, client?.getSnapshot ?? emptySnapshot);
  const [profiles, setProfiles] = useState<{ scope: string; values: EngineConfigurationSummary[] }>();
  const current = agent?.executionPreferences ?? inherited;
  useEffect(() => {
    if (client && key && agent) client.begin(key, agent.engine, current);
  }, [client, key, agent?.engine, current]);
  const load = () => {
    if (!client) return;
    if (key && !client.getState().drafts.get(key)?.loaded) void client.refresh(key);
    void client.models().then(
      (values) => setProfiles({ scope: client.scope, values }),
      () => setProfiles({ scope: client.scope, values: [] }),
    );
  };
  const available = profiles?.scope === client?.scope ? (profiles?.values ?? []) : [];
  const bound = available.find(
    (profile) => profile.engine === agent?.engine && profile.boundAgents?.some((item) => item.id === agent.id),
  );
  const actual = state?.drafts.get(key ?? "")?.current ?? current;
  const effective: ExecutionPreferences = {
    model: actual.model ?? bound?.model ?? null,
    reasoningEffort: actual.reasoningEffort ?? bound?.reasoningEffort ?? null,
  };
  const models = [
    ...new Set(
      [
        actual.model,
        bound?.model,
        ...available.filter((profile) => profile.engine === agent?.engine).map((profile) => profile.model),
      ].filter((value): value is string => !!value),
    ),
  ];
  const draft = key ? state?.drafts.get(key) : undefined;
  const status = draft?.pending
    ? draft.status === "unknown"
      ? draft.busy
        ? "正在核对 Agent 设置回执…"
        : "Agent 设置结果待核对；暂不能发送消息。"
      : "正在应用于 Agent…"
    : draft?.status === "conflict"
      ? "Agent 设置已变化，请重置修改后重新应用。"
      : undefined;
  const apply = (candidate: ExecutionPreferences) => {
    if (!client || !key || !draft || draft.busy || draft.pending) return;
    // A null conversation candidate inherits the Agent. Preserve that Agent's present default on bulk apply.
    client.change(key, {
      model: candidate.model ?? draft.current.model,
      reasoningEffort: candidate.reasoningEffort ?? draft.current.reasoningEffort,
    });
    void client.apply(key);
    return client.getState().drafts.get(key)?.pending?.id;
  };
  return {
    key,
    draft,
    status,
    models,
    effective,
    load,
    apply,
    blocked: !!draft?.busy || !!draft?.pending,
    check: () => key && client?.check(key),
  };
}
