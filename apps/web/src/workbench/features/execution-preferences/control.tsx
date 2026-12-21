import { useEffect, useSyncExternalStore } from "react";
import { FieldDescription } from "../../components/ui/field-description";
import { Button } from "../../components/ui/button";
import type { ConversationExecutionPreferences } from "@cwb/runtime-core";
import type { ExecutionPreferencesClient } from "./client";
import { ExecutionOptionsPopover } from "./popover";

export function useExecutionOptions(
  client: ExecutionPreferencesClient | undefined,
  conversationId: string | undefined,
  engine: string | undefined,
  current?: ConversationExecutionPreferences,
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
    blocked: !!conversationId && !!client?.blocked(conversationId),
  };
}
const emptySubscribe = () => () => {};
const emptySnapshot = () => undefined;

export function ConversationExecutionOptions({
  client,
  conversationId,
  active,
  preparePresentation,
}: {
  client: ExecutionPreferencesClient;
  conversationId: string;
  active?: boolean;
  preparePresentation(): Promise<() => void>;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const draft = state.drafts.get(conversationId);
  if (!draft) return null;
  const status = draft.busy
    ? draft.status === "unknown"
      ? "正在核对原设置回执…"
      : "正在保存设置…"
    : draft.pending
      ? "设置结果待核对；暂不能发送消息。"
      : draft.status === "conflict"
        ? "会话设置已变化，请比较后明确重新应用。"
        : !draft.loaded
          ? "尚未读取会话设置。"
          : draft.edited
            ? "候选尚未应用。"
            : "当前设置已保存。";
  return (
    <ExecutionOptionsPopover
      active={active}
      engine={draft.engine}
      candidate={draft.candidate}
      status={status}
      error={draft.error}
      disabled={!state.connected || draft.busy || !!draft.pending}
      canApply={draft.loaded && !draft.loading}
      conflict={draft.status === "conflict"}
      preparePresentation={preparePresentation}
      onOpen={() => {
        void client.refresh(conversationId);
      }}
      onChange={(patch) => client.change(conversationId, patch)}
      onApply={(rebase) => {
        void client.apply(conversationId, rebase);
      }}
      onUseCurrent={draft.loaded && !draft.pending ? () => client.useCurrent(conversationId) : undefined}
      details={
        <>
          <FieldDescription title={client.origin.instanceId}>来源：{client.origin.label}</FieldDescription>
          <FieldDescription>
            当前模型：{draft.current.model ?? "继承 Agent"}；推理：{draft.current.reasoningEffort ?? "继承 Agent"}
            。仅影响尚未启动的任务。
          </FieldDescription>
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
