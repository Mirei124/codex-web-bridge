import type {
  RuntimeTraceItem,
  StoredExecution,
  StoredPendingRequest,
  StoredSteering,
  TraceActivity,
} from "@cwb/runtime-core";
import { traceItemKey } from "./details";

import { traceSpan } from "./timing";
export const traceExecutionInput = (execution: StoredExecution) =>
  execution.origin?.kind === "browser-continuation" ? "人工接管已完成，继续原任务" : execution.input;
export const traceMessageSummary = (execution: StoredExecution) => {
  const characters = Array.from(traceExecutionInput(execution).replace(/\s+/gu, " ").trim().slice(0, 202));
  return characters.length > 100 ? characters.slice(0, 100).join("") + "…" : characters.join("") || "空消息";
};
const key = (...parts: unknown[]) => JSON.stringify(parts);
type BaseRow = {
  key: string;
  round: number;
  label: string;
  execution: StoredExecution;
  sequence?: number;
  attempt?: number;
};
export type TimedRow = BaseRow & { item: RuntimeTraceItem; span?: ReturnType<typeof traceSpan> };
export type TextRow = BaseRow & {
  body: string;
  kind: "user" | "reply" | "interaction";
  request?: { key: string; summary?: string; stateText: string };
};
export type TimelineRow = TimedRow | TextRow;
const requestStatus = {
  pending: "等待处理",
  responding: "正在提交回复",
  submitted: "回复已提交",
  resolved: "请求已结束",
  unknown: "结果未确认",
};
const decisions = { accept: "同意", decline: "拒绝", cancel: "取消" };
const steeringStatus = { sending: "正在提交", accepted: "已接受", rejected: "未接受", unknown: "结果未知" };

export function timelineRows(
  items: RuntimeTraceItem[],
  executions: StoredExecution[],
  pending: readonly StoredPendingRequest[],
  steering: readonly StoredSteering[],
  activity: readonly TraceActivity[],
): TimelineRow[] {
  const evidence = new Map<string, TraceActivity[]>();
  for (const event of activity) {
    const records = evidence.get(event.executionId) ?? [];
    if (!evidence.has(event.executionId)) evidence.set(event.executionId, records);
    records.push(event);
  }
  const rows = executions.flatMap<TimelineRow>((execution, index) => {
    const round = index + 1;
    const base = { round, execution };
    const events = [...(evidence.get(execution.id) ?? [])].sort((a, b) => a.sequence - b.sequence);
    const first = (kind: TraceActivity["kind"]) => events.find((event) => event.kind === kind);
    const result: TimelineRow[] = [
      {
        ...base,
        key: execution.id + ":input",
        label: execution.origin || execution.cronSource ? "系统通知" : "用户输入",
        body: traceExecutionInput(execution),
        kind: "user",
        sequence: first("input")?.sequence,
      },
      ...items
        .filter((item) => item.executionId === execution.id)
        .map((item) => ({
          ...base,
          key: traceItemKey(item),
          label: item.kind === "reasoning" ? "公开推理" : (item.name ?? item.toolKind ?? "工具"),
          item,
          attempt: item.attempt,
          span: traceSpan(item),
          sequence: events.find(
            (event) => event.kind === "tool" && event.attempt === item.attempt && event.itemId === item.itemId,
          )?.sequence,
        }))
        .sort((a, b) => a.item.attempt - b.item.attempt || (a.span?.start ?? Infinity) - (b.span?.start ?? Infinity)),
      ...steering
        .filter((item) => item.executionId === execution.id)
        .map((item) => ({
          ...base,
          key: execution.id + ":steering:" + item.id,
          label: "追加输入",
          body: item.input + "\n\n" + steeringStatus[item.state],
          kind: "user" as const,
          attempt: item.attempt,
          sequence: events.find((event) => event.kind === "steering" && event.steeringId === item.id)?.sequence,
        })),
    ];
    // Resolved requests are absent from the live snapshot. Recover only their public state and decision from journal records.
    const requests = new Map<string | number, Extract<TraceActivity, { kind: "request" }>>();
    for (const event of events) {
      if (event.kind !== "request") continue;
      const previous = requests.get(event.requestId);
      const request =
        event.state === "pending" || (event.attempt !== undefined && previous?.attempt !== event.attempt)
          ? event
          : { ...previous, ...event };
      requests.set(event.requestId, request);
      const label = request.requestKind === "input" ? "提问" : "授权请求";
      const stateText = [
        requestStatus[event.state],
        request.decision ? "选择：" + decisions[request.decision] : undefined,
        request.responseAccepted ? "回复已被接收" : undefined,
      ]
        .filter(Boolean)
        .join(" · ");
      result.push({
        ...base,
        key: key(execution.id, "request", event.sequence),
        label,
        attempt: request.attempt,
        kind: "interaction",
        sequence: event.sequence,
        request: { key: key(request.attempt, request.requestId), summary: request.summary, stateText },
        body: [request.summary, stateText].filter(Boolean).join(" · "),
      });
    }
    for (const request of pending.filter((item) => item.executionId === execution.id)) {
      const previous = requests.get(request.requestId);
      if (
        previous &&
        previous.attempt === request.attempt &&
        previous.state === request.state &&
        previous.responseAccepted === request.responseAccepted
      )
        continue;
      const decision = request.responseIntent?.decision;
      const stateText = [
        requestStatus[request.state],
        decision === "accept" || decision === "decline" || decision === "cancel"
          ? "选择：" + decisions[decision]
          : undefined,
        request.responseAccepted ? "回复已被接收" : undefined,
      ]
        .filter(Boolean)
        .join(" · ");
      result.push({
        ...base,
        key: key(execution.id, "request", request.attempt, request.requestId),
        label: request.kind === "input" ? "提问" : "授权请求",
        attempt: request.attempt,
        kind: "interaction",
        body: stateText,
        request: { key: key(request.attempt, request.requestId), stateText },
      });
    }
    if (execution.status === "cancelled")
      result.push({
        ...base,
        key: execution.id + ":cancelled",
        label: "停止执行",
        body: "执行已取消",
        kind: "interaction",
        sequence: first("cancelled")?.sequence,
        attempt: execution.attempts,
      });
    if (execution.output !== undefined)
      result.push({
        ...base,
        key: execution.id + ":output",
        label: "助手回复",
        body: execution.output,
        kind: "reply",
        sequence: first("reply")?.sequence,
        attempt: execution.attempts,
      });
    return result;
  });
  // Known journal order remains authoritative across rounds. Undated legacy rows retain their structural position in the round, without invented time.
  const ordered = rows.filter((row) => row.sequence !== undefined).sort((a, b) => a.sequence! - b.sequence!);
  for (const row of rows.filter((row) => row.sequence === undefined)) {
    const sameRound = ordered.findIndex((value) => value.round === row.round);
    if (sameRound < 0) {
      const next = ordered.findIndex((value) => value.round > row.round);
      ordered.splice(next < 0 ? ordered.length : next, 0, row);
    } else if ("body" in row && row.label !== "追加输入" && row.kind === "user") ordered.splice(sameRound, 0, row);
    else {
      const next = ordered.reduce((last, value, index) => (value.round === row.round ? index + 1 : last), 0);
      ordered.splice(next, 0, row);
    }
  }
  return ordered;
}
