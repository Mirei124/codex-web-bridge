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
    <div className="execution-trace-details">
      <div className="execution-trace-metadata">
        <p>
          状态：{executionLabels[execution.status]} · 尝试 {execution.attempts}
        </p>
        <p>模型：{execution.effectivePreferences?.model ?? "未记录"}</p>
        <p>推理等级：{execution.resolvedReasoningEffort ?? "未记录"}</p>
        <p>{readContext ? "主回合计时见本轮引擎信息" : "主回合总耗时未记录"}</p>
        {bounds && (
          <p>
            已记录观察区间（非主回合总耗时）：{new Date(bounds.start).toLocaleString()} —{" "}
            {new Date(bounds.end).toLocaleString()}
          </p>
        )}
      </div>
      <section data-trace-event={execution.id + ":input"}>
        <h4>{execution.origin?.kind === "browser-continuation" || execution.cronSource ? "系统通知" : "原用户输入"}</h4>
        <pre tabIndex={0}>{traceExecutionInput(execution)}</pre>
      </section>
      <section data-trace-event={execution.id + ":output"}>
        <h4>助手输出</h4>
        {execution.output !== undefined ? <pre tabIndex={0}>{execution.output}</pre> : <p>尚无已记录的助手输出。</p>}
        {execution.output !== undefined && <p>尝试 {execution.attempts}</p>}
      </section>
      {execution.error && (
        <p role="alert" className="execution-trace-error">
          {execution.error}
        </p>
      )}
      {steering
        .filter((item) => item.executionId === execution.id)
        .map((item) => (
          <section key={item.id} data-trace-event={execution.id + ":steering:" + item.id}>
            <h4>
              用户追加消息 ·{" "}
              {{ sending: "正在提交", accepted: "已接受", rejected: "未接受", unknown: "结果未知" }[item.state]}
            </h4>
            {item.attempt !== undefined && <p>尝试 {item.attempt}</p>}
            <pre tabIndex={0}>{item.input}</pre>
            {item.error && <p className="execution-trace-error">{item.error}</p>}
          </section>
        ))}
      {[...requests].map(([key, rows]) => {
        const summaries = [...new Set(rows.flatMap((row) => (row.request?.summary ? [row.request.summary] : [])))];
        return (
          <section key={key} className="trace-public-item" data-trace-request-group>
            <h4>{rows[0]!.label}</h4>
            {rows[0]!.attempt !== undefined && <p>尝试 {rows[0]!.attempt}</p>}
            {summaries.map((summary) => (
              <p key={summary}>{summary}</p>
            ))}
            {rows.map((row) => (
              <p key={row.key} data-trace-event={row.key}>
                {row.request?.stateText} · 时间未记录
              </p>
            ))}
          </section>
        );
      })}
      {execution.status === "cancelled" && (
        <p data-trace-event={execution.id + ":cancelled"}>停止执行 · 已取消 · 尝试 {execution.attempts}</p>
      )}
      {title?.executionId === execution.id && (
        <p>
          标题辅助调用（独立） · {title.state} ·{" "}
          {Number.isFinite(start) && Number.isFinite(end) && end >= start ? traceDuration(end - start) : "时长未记录"}
        </p>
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
    </div>
  );
}
