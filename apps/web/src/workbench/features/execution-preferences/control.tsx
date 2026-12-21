import { useEffect, useRef, useSyncExternalStore } from "react";
import { FieldDescription } from "../../components/ui/field-description";
import { Button } from "../../components/ui/button";
import type { Agent, ConversationExecutionPreferences } from "@cwb/runtime-core";
import type { ExecutionPreferencesClient } from "./client";
import { useAgentOptions } from "./agent-options";
import { ExecutionOptionsPopover } from "./popover";

export function useExecutionOptions(
  client: ExecutionPreferencesClient | undefined,
  conversationId: string | undefined,
  engine: string | undefined,
  current?: ConversationExecutionPreferences,
  agentId?: string,
) {
  const state = useSyncExternalStore(client?.subscribe ?? emptySubscribe, client?.getSnapshot ?? emptySnapshot);
  useEffect(() => {
    if (!client || !conversationId || !engine) return;
    client.begin(conversationId, engine, current);
    if (!client.getState().drafts.get(conversationId)?.loaded) void client.refresh(conversationId);
  }, [client, conversationId, engine, current]);
  return {
    draft: conversationId ? state?.drafts.get(conversationId) : undefined,
    connected: state?.connected ?? false,
    blocked:
      (!!conversationId && !!client?.blocked(conversationId)) || (!!agentId && !!client?.blocked(`agent:${agentId}`)),
  };
}
const emptySubscribe = () => () => {};
const emptySnapshot = () => undefined;

export function ConversationExecutionOptions({
  client,
  conversationId,
  agent,
  active,
  preparePresentation,
}: {
  client: ExecutionPreferencesClient;
  conversationId: string;
  agent?: Agent;
  active?: boolean;
  preparePresentation(): Promise<() => void>;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const draft = state.drafts.get(conversationId);
  const bulk = useAgentOptions(client, agent);
  const initiated = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!initiated.current || bulk.draft?.receipt?.intent.id !== initiated.current) return;
    initiated.current = undefined;
    void client.refresh(conversationId).then(() => client.useCurrent(conversationId));
  }, [bulk.draft?.receipt, client, conversationId]);
  if (!draft) return null;
  const status = draft.busy
    ? "正在保存设置…"
    : draft.pending
      ? "设置结果待核对；暂不能发送消息。"
      : draft.status === "conflict"
        ? "会话设置已变化，请比较后明确重新应用。"
        : !draft.loaded
          ? "尚未读取会话设置。"
          : undefined;
  return (
    <ExecutionOptionsPopover
      active={active}
      engine={draft.engine}
      candidate={draft.candidate}
      models={bulk.models}
      inherited={bulk.effective}
      onApplyAgent={
        agent
          ? () => {
              initiated.current = bulk.apply(draft.candidate);
            }
          : undefined
      }
      agentApplyDisabled={!bulk.draft?.loaded || bulk.blocked || bulk.draft.status === "conflict"}
      status={bulk.status ?? status}
      error={bulk.draft?.error || draft.error}
      disabled={!state.connected || draft.busy || !!draft.pending || bulk.blocked}
      canApply={draft.loaded && !draft.loading}
      conflict={draft.status === "conflict"}
      preparePresentation={preparePresentation}
      onOpen={() => {
        void client.refresh(conversationId);
        bulk.load();
      }}
      onChange={(patch) => client.change(conversationId, patch)}
      onApply={(rebase) => {
        void client.apply(conversationId, rebase);
      }}
      onUseCurrent={
        draft.loaded && !draft.pending
          ? () => {
              client.useCurrent(conversationId);
              if (bulk.key) client.useCurrent(bulk.key);
            }
          : undefined
      }
      details={
        <>
          {(draft.status === "conflict" || bulk.draft?.status === "conflict") && (
            <FieldDescription>
              当前模型：{draft.current.model ?? bulk.effective.model ?? "继承 Agent"}；推理：
              {draft.current.reasoningEffort ?? bulk.effective.reasoningEffort ?? "继承 Agent"}
            </FieldDescription>
          )}
          {bulk.draft?.pending && (
            <Button
              type="button"
              variant="outline"
              disabled={!state.connected || bulk.draft.busy}
              onClick={() => void bulk.check()}
            >
              只读核对 Agent 设置回执
            </Button>
          )}
          {draft.pending && (
            <>
              <FieldDescription>原请求：{draft.pending.id}</FieldDescription>
              <Button
                variant="outline"
                type="button"
                disabled={!state.connected || draft.busy}
                onClick={() => {
                  void client.check(conversationId);
                }}
              >
                只读核对原设置回执
              </Button>
            </>
          )}
        </>
      }
    />
  );
}
