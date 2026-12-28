import { TraceBody, TraceDescription, TraceHeading, TraceSection, TraceTextBlock } from "../../components/ui/trace";
import { MessageNotice } from "../../components/ui/message";
import { TraceRoundContext } from "./round-context";
import type { TraceClient } from "./client";
import type {
  ConversationTitleGeneration,
  RuntimeTraceItem,
  StoredExecution,
  StoredPendingRequest,
  StoredSteering,
  TraceActivity,
} from "@cwb/runtime-core";
import { executionLabels } from "../execution-labels";
import { timelineRows, traceExecutionInput, type TimelineRow, type TextRow } from "./timeline-data";
import { TraceDetails, traceDuration } from "./details";
function observedBounds(items: RuntimeTraceItem[]) {
  const windows = items.flatMap((item) => {
    const value = item.timing?.observedWindow ?? (item.timing?.source === "observed" ? item.timing : undefined);
    const start = Date.parse(value?.startedAt ?? ""),
      end = Date.parse(value?.finishedAt ?? "");
    return Number.isFinite(start) && Number.isFinite(end) && end >= start ? [{ start, end }] : [];
  });
  return windows.length
    ? { start: Math.min(...windows.map((w) => w.start)), end: Math.max(...windows.map((w) => w.end)) }
    : undefined;
}
export function ExecutionTraceDetails({
  execution,
  items,
  steering,
  pending = [],
  activity = [],
  events = timelineRows(items, [execution], pending, steering, activity),
  selectedKey,
  initialAttempt,
  title,
  readContext,
  contextUnavailable,
  refreshContext = 0,
}: {
  execution: StoredExecution;
  items: RuntimeTraceItem[];
  steering: readonly StoredSteering[];
  pending?: readonly StoredPendingRequest[];
  activity?: readonly TraceActivity[];
  events?: readonly TimelineRow[];
  selectedKey?: string;
  initialAttempt?: number;
  title?: ConversationTitleGeneration;
  readContext?: TraceClient["readContext"];
  contextUnavailable?: boolean;
  refreshContext?: number;
}) {
  const bounds = observedBounds(items);
  const start = Date.parse(title?.startedAt ?? ""),
    end = Date.parse(title?.finishedAt ?? "");
  const requests = new Map<string, TextRow[]>();
  for (const row of events) {
    if (!("body" in row) || !row.request) continue;
    const group = requests.get(row.request.key) ?? [];
    group.push(row);
    requests.set(row.request.key, group);
  }
  return (
    <TraceBody>
      <TraceBody>
        <TraceDescription>
          状态：{executionLabels[execution.status]} · 尝试 {execution.attempts}
        </TraceDescription>
        <TraceDescription>模型：{execution.effectivePreferences?.model ?? "未记录"}</TraceDescription>
        <TraceDescription>推理等级：{execution.resolvedReasoningEffort ?? "未记录"}</TraceDescription>
        <TraceDescription>
          {contextUnavailable
            ? "当前无法读取原执行计时"
            : readContext
              ? "主回合计时见本轮引擎信息"
              : "主回合总耗时未记录"}
        </TraceDescription>
        {bounds && (
          <TraceDescription>
            已记录观察区间（非主回合总耗时）：{new Date(bounds.start).toLocaleString()} —{" "}
            {new Date(bounds.end).toLocaleString()}
          </TraceDescription>
        )}
      </TraceBody>
      <TraceSection data-trace-event={execution.id + ":input"}>
        <TraceHeading>
          {execution.origin?.kind === "browser-continuation" || execution.cronSource ? "系统通知" : "原用户输入"}
        </TraceHeading>
        <TraceTextBlock>{traceExecutionInput(execution)}</TraceTextBlock>
      </TraceSection>
      <TraceSection data-trace-event={execution.id + ":output"}>
        <TraceHeading>助手输出</TraceHeading>
        {execution.output !== undefined ? (
          <TraceTextBlock>{execution.output}</TraceTextBlock>
        ) : (
          <TraceDescription>尚无已记录的助手输出。</TraceDescription>
        )}
        {execution.output !== undefined && <TraceDescription>尝试 {execution.attempts}</TraceDescription>}
      </TraceSection>
      {execution.error && <MessageNotice role="alert">{execution.error}</MessageNotice>}
      {steering
        .filter((item) => item.executionId === execution.id)
        .map((item) => (
          <TraceSection key={item.id} data-trace-event={execution.id + ":steering:" + item.id}>
            <TraceHeading>
              用户追加消息 ·{" "}
              {{ sending: "正在提交", accepted: "已接受", rejected: "未接受", unknown: "结果未知" }[item.state]}
            </TraceHeading>
            {item.attempt !== undefined && <TraceDescription>尝试 {item.attempt}</TraceDescription>}
            <TraceTextBlock>{item.input}</TraceTextBlock>
            {item.error && <MessageNotice role="alert">{item.error}</MessageNotice>}
          </TraceSection>
        ))}
      {[...requests].map(([key, rows]) => {
        const summaries = [...new Set(rows.flatMap((row) => (row.request?.summary ? [row.request.summary] : [])))];
        return (
          <TraceSection key={key} data-trace-request-group>
            <TraceHeading>{rows[0]!.label}</TraceHeading>
            {rows[0]!.attempt !== undefined && <TraceDescription>尝试 {rows[0]!.attempt}</TraceDescription>}
            {summaries.map((summary) => (
              <TraceDescription key={summary}>{summary}</TraceDescription>
            ))}
            {rows.map((row) => (
              <TraceDescription data-trace-event={row.key} key={row.key}>
                {row.request?.stateText} · 时间未记录
              </TraceDescription>
            ))}
          </TraceSection>
        );
      })}
      {execution.status === "cancelled" && (
        <TraceDescription data-trace-event={execution.id + ":cancelled"}>
          停止执行 · 已取消 · 尝试 {execution.attempts}
        </TraceDescription>
      )}
      {title?.executionId === execution.id && (
        <TraceDescription>
          标题辅助调用（独立） · {title.state} ·{" "}
          {Number.isFinite(start) && Number.isFinite(end) && end >= start ? traceDuration(end - start) : "时长未记录"}
        </TraceDescription>
      )}
      <TraceRoundContext
        key={selectedKey}
        execution={execution}
        items={items}
        read={readContext}
        refresh={refreshContext}
        initialAttempt={initialAttempt}
      />
      <TraceDetails items={items} />
    </TraceBody>
  );
}
