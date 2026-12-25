import {
  isExecutionPreferencesReceipt,
  validConversationExecutionPreferences,
  type ExecutionPreferencesReceiptReply,
} from "@cwb/runtime-core";
import { requestHash, conversationStartReply } from "./runtime-actions.js";
import { redactConversationPayload, withoutConversationPrompt } from "./redaction.js";
import { RemoteError, record, uuid } from "./types.js";
import type { RemoteHostStore } from "./store.js";
interface ReadSession {
  secrets: readonly string[];
  password?: string;
}
interface Context {
  store: RemoteHostStore;
  read<T>(
    hostId: string,
    instanceId: string,
    path: string,
    transform: (value: unknown, session: ReadSession) => T,
  ): Promise<T>;
}
export class RemoteConversationOptions {
  constructor(private readonly context: Context) {}
  startReceipt(hostId: string, instanceId: string, requestId: string) {
    if (!uuid(requestId)) throw new RemoteError("请求 ID 无效。", 400);
    const original = () => {
      const operation = this.context.store.runtimeOperation(requestId);
      if (
        operation &&
        (operation.hostId !== hostId || operation.instanceId !== instanceId || operation.action !== "startConversation")
      )
        throw new RemoteError("原请求属于不同设备、实例或动作。", 409);
      return operation;
    };
    original();
    return this.context.read(
      hostId,
      instanceId,
      `/conversation-starts/${encodeURIComponent(requestId)}`,
      (value, session) => {
        const operation = original();
        if (record(value) && value.state === "not_found" && Object.keys(value).length === 1) return value;
        if (!conversationStartReply(value, requestId)) throw new RemoteError("远端首消息回执无效。", 502);
        if (operation && (operation.target !== requestId || operation.nativeRequestHash !== requestHash(value.intent)))
          throw new RemoteError("远端首消息原意图不一致。", 409);
        if (operation)
          this.context.store.confirmRuntimeIntent(requestId, requestHash(value.intent), {
            conversationId: value.conversation.id,
            agentId: value.conversation.agentId,
            id: value.execution.id,
          });
        return redactConversationPayload({ ...value, conversation: withoutConversationPrompt(value.conversation) }, [
          ...session.secrets,
          ...(session.password ? [session.password] : []),
        ]);
      },
    );
  }

  preferences(hostId: string, instanceId: string, conversationId: string) {
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(conversationId)) throw new RemoteError("会话身份无效。", 400);
    return this.context.read(
      hostId,
      instanceId,
      `/conversations/${encodeURIComponent(conversationId)}/execution-preferences`,
      (value) => {
        if (!validConversationExecutionPreferences(value)) throw new RemoteError("远端会话设置无效。", 502);
        return value;
      },
    );
  }
  receipt(hostId: string, instanceId: string, requestId: string): Promise<ExecutionPreferencesReceiptReply> {
    if (!uuid(requestId)) throw new RemoteError("请求身份无效。", 400);
    const original = () => {
      const operation = this.context.store.runtimeOperation(requestId);
      if (
        operation &&
        (operation.hostId !== hostId ||
          operation.instanceId !== instanceId ||
          operation.action !== "saveExecutionPreferences")
      )
        throw new RemoteError("原设置请求属于不同设备、实例或动作。", 409);
      return operation;
    };
    original();
    return this.context.read(
      hostId,
      instanceId,
      `/conversation-execution-preferences/${encodeURIComponent(requestId)}`,
      (value) => {
        const operation = original();
        if (record(value) && value.state === "not_found" && Object.keys(value).length === 1)
          return { state: "not_found" } as const;
        if (!isExecutionPreferencesReceipt(value) || value.intent.id !== requestId)
          throw new RemoteError("远端设置回执无效。", 502);
        if (operation && (operation.target !== requestId || operation.nativeRequestHash !== requestHash(value.intent)))
          throw new RemoteError("远端设置原意图不一致。", 409);
        if (operation)
          this.context.store.confirmRuntimeIntent(requestId, requestHash(value.intent), {
            id: requestId,
            ...("agentId" in value.intent
              ? { agentId: value.intent.agentId }
              : { conversationId: value.intent.conversationId }),
            revision: value.applied.revision,
            state: "accepted",
          });
        return value;
      },
    );
  }
}
