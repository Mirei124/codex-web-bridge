import { cronBashApprovalMethod } from "@cwb/runtime-core";
import type { RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { WorkbenchRoute } from "../../navigation/routes";
import { requestKind } from "../request-kind";
import { conflictKey, requestKey, takeoverKey, type PendingFocus } from "./target";

export interface PendingItem extends PendingFocus {
  readonly route: WorkbenchRoute;
  readonly title: string;
  readonly conversation: string;
  readonly agent: string;
  readonly device: string;
  readonly offline: boolean;
  readonly state: string;
  readonly detail: string;
  readonly takeoverAgentId?: string;
}

export function pendingRoute(
  conversation: RuntimeSnapshot["conversations"][number],
  target?: { hostId: string; instanceId: string },
): WorkbenchRoute {
  const groupId = conversation.purpose?.groupId;
  return target
    ? {
        kind: "devices",
        hostId: target.hostId,
        remoteInstanceId: target.instanceId,
        remoteConversationId: conversation.id,
        ...(groupId ? { groupId } : {}),
      }
    : groupId
      ? { kind: "groups", groupId }
      : { kind: "conversation", conversationId: conversation.id };
}

export function devicePendingItems(
  snapshot: RuntimeSnapshot,
  source: string,
  device: string,
  offline: boolean,
  target?: { hostId: string; instanceId: string },
): PendingItem[] {
  const item = (conversationId: string, key: string, title: string, state: string, detail: string): PendingItem[] => {
    const conversation = snapshot.conversations.find((value) => value.id === conversationId);
    if (!conversation) return [];
    const groupId = conversation.purpose?.groupId;
    return [
      {
        key,
        source,
        conversationId,
        title,
        state,
        detail,
        device,
        offline,
        agent: snapshot.agents.find((value) => value.id === conversation.agentId)?.name ?? conversation.agentId,
        conversation: conversation.title ?? (groupId ? "群成员执行" : "会话"),
        route: pendingRoute(conversation, target),
      },
    ];
  };
  return [
    ...(snapshot.browserTakeoverRequests ?? []).flatMap((request) =>
      item(
        request.owner.conversationId,
        takeoverKey(request.owner.leaseId, request.id),
        "浏览器接管",
        "待接管",
        request.reason,
      ).map((value) => ({ ...value, takeoverAgentId: request.agentId })),
    ),
    ...snapshot.pending
      .filter((value) => value.state !== "resolved")
      .flatMap((request) => {
        const proposal = request.method === cronBashApprovalMethod;
        const title = proposal
          ? "Bash 计划审批"
          : requestKind(request) === "approval"
            ? "原生审批"
            : requestKind(request) === "input"
              ? "原生提问"
              : "原生请求";
        const state =
          request.state === "unknown" || request.attempt === undefined || !request.nativeTurnId
            ? "待核对"
            : request.state === "pending"
              ? "待处理"
              : "已发送待确认";
        const params =
          request.params && typeof request.params === "object" ? (request.params as Record<string, unknown>) : {};
        const question = Array.isArray(params.questions) ? params.questions[0]?.question : undefined;
        const detail =
          (proposal
            ? [params.toolName]
            : [params.command, params.toolName, params.path, question, params.message, request.method]
          ).find((value): value is string => typeof value === "string" && !!value.trim()) ?? "";
        return item(request.conversationId, requestKey(request), title, state, detail);
      }),
    ...snapshot.executions
      .filter((value) => value.status === "configuration-blocked")
      .flatMap((value) => item(value.conversationId, conflictKey(value.id), "启动配置冲突", "待修正", value.input)),
  ];
}
