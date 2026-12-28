import { Activity } from "lucide-react";
import type { GroupDelivery, StoredPendingRequest } from "@cwb/runtime-core";
import { ItemButton, ItemContent, ItemTitle } from "../components/ui/item";
import type { groupDeliverySource } from "./group-activity";

type DeliverySource = ReturnType<typeof groupDeliverySource>;
type Feedback =
  | "failed"
  | "unknown"
  | "offline"
  | "approval"
  | "input"
  | "queued"
  | "running"
  | "waiting"
  | "cancelled"
  | "completed";
const feedbackLabels: Record<Feedback, string> = {
  failed: "失败",
  unknown: "待核对",
  offline: "设备离线",
  approval: "待审批",
  input: "待你回答",
  queued: "排队",
  running: "执行中",
  waiting: "等待",
  cancelled: "已取消",
  completed: "已完成",
};

export function originalDeliveryPending(source: DeliverySource): StoredPendingRequest | undefined {
  const { execution, target, remoteConnected } = source;
  if (!execution || (target && !remoteConnected) || ["completed", "failed", "cancelled"].includes(execution.status))
    return;
  return source.snapshot?.pending.find(
    (request) =>
      request.executionId === execution.id &&
      request.conversationId === execution.conversationId &&
      (request.attempt === undefined || request.attempt === execution.attempts) &&
      (!request.nativeTurnId || request.nativeTurnId === execution.nativeTurnId) &&
      ["pending", "responding", "unknown"].includes(request.state) &&
      !request.responseAccepted,
  );
}

export function deliveryFeedback(delivery: GroupDelivery, source?: DeliverySource): Feedback {
  if (
    delivery.state === "completed" ||
    delivery.state === "cancelled" ||
    delivery.state === "failed" ||
    delivery.state === "unknown"
  )
    return delivery.state;
  if (!source) return "waiting";
  if (source.target && !source.remoteConnected) return "offline";
  const execution = source.execution;
  if (
    execution?.status === "completed" ||
    execution?.status === "failed" ||
    execution?.status === "cancelled" ||
    execution?.status === "unknown"
  )
    return execution.status;
  const pending = originalDeliveryPending(source);
  if (pending?.kind === "input" || delivery.requests?.pendingInput) return "input";
  if (pending || delivery.requests?.pendingApproval) return "approval";
  if (delivery.state === "active" && execution?.status === "queued") return "queued";
  if (delivery.state === "active" && execution?.status === "running") return "running";
  return "waiting";
}

export function GroupExecutionSummary({
  states,
  supplemental,
  onOpen,
}: {
  states: readonly Feedback[];
  supplemental?: string;
  onOpen(source: HTMLButtonElement): void;
}) {
  const showDeliveries = states.some((state) => state !== "completed");
  if (!showDeliveries && !supplemental) return null;
  const counts = new Map<Feedback, number>();
  for (const state of states) counts.set(state, (counts.get(state) ?? 0) + 1);
  const status = showDeliveries
    ? (Object.keys(feedbackLabels) as Feedback[])
        .flatMap((state) => {
          const count = counts.get(state);
          return count ? [`${count} 项${feedbackLabels[state]}`] : [];
        })
        .join(" · ")
    : "";
  const summary = [status, supplemental].filter(Boolean).join(" · ");
  return (
    <ItemButton
      size="compact"
      className="w-fit max-w-full"
      onClick={(event) => onOpen(event.currentTarget)}
      aria-label={`查看执行详情 · ${summary}`}
    >
      <Activity aria-hidden className="size-4 shrink-0" />
      <ItemContent>
        <ItemTitle title={summary}>{summary}</ItemTitle>
      </ItemContent>
    </ItemButton>
  );
}
