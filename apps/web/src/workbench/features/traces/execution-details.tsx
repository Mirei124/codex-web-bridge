import { TraceRoundContext } from "./round-context";
import type { TraceClient } from "./client";
import type {
  ConversationTitleGeneration,
  RuntimeTraceItem,
  StoredExecution,
  StoredPendingRequest,
  StoredSteering,
} from "@cwb/runtime-core";
import { TraceDetails, traceDuration } from "./details";
export const traceExecutionInput = (execution: StoredExecution) =>
  execution.origin?.kind === "browser-continuation" ? "人工接管已完成，继续原任务" : execution.input;
export const traceMessageSummary = (execution: StoredExecution) => {
  const characters = Array.from(traceExecutionInput(execution).replace(/\s+/gu, " ").trim().slice(0, 202));
  return characters.length > 100 ? characters.slice(0, 100).join("") + "…" : characters.join("") || "空消息";
};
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
  pending,
  title,
  readContext,
  refreshContext = 0,
}: {
  execution: StoredExecution;
  items: RuntimeTraceItem[];
  steering: readonly StoredSteering[];
  pending: readonly StoredPendingRequest[];
  title?: ConversationTitleGeneration;
  readContext?: TraceClient["readContext"];
  refreshContext?: number;
}) {
  const bounds = observedBounds(items);
  const start = Date.parse(title?.startedAt ?? ""),
    end = Date.parse(title?.finishedAt ?? "");
  return (
    <div className="execution-trace-details">
      <h3>本轮调用详情</h3>
      <div className="execution-trace-metadata">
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
      <h4>{execution.origin?.kind === "browser-continuation" ? "系统通知" : "原用户输入"}</h4>
      <pre tabIndex={0}>{traceExecutionInput(execution)}</pre>
      <h4>助手输出</h4>
      {execution.output !== undefined ? <pre tabIndex={0}>{execution.output}</pre> : <p>尚无已记录的助手输出。</p>}
      {execution.error && (
        <p role="alert" className="execution-trace-error">
          {execution.error}
        </p>
      )}
      {steering
        .filter((item) => item.executionId === execution.id)
        .map((item) => (
          <section key={item.id}>
            <h4>
              用户追加消息 ·{" "}
              {{ sending: "正在提交", accepted: "已接受", rejected: "未接受", unknown: "结果未知" }[item.state]}
            </h4>
            <pre tabIndex={0}>{item.input}</pre>
            {item.error && <p className="execution-trace-error">{item.error}</p>}
          </section>
        ))}
      {pending
        .filter((request) => request.executionId === execution.id)
        .map((request) => (
          <p key={JSON.stringify([request.requestId, request.attempt])}>
            授权/提问 · {request.kind ?? "请求"} · {request.state} · 时间未记录
          </p>
        ))}
      {title?.executionId === execution.id && (
        <p>
          标题辅助调用（独立） · {title.state} ·{" "}
          {Number.isFinite(start) && Number.isFinite(end) && end >= start ? traceDuration(end - start) : "时长未记录"}
        </p>
      )}
      <TraceRoundContext execution={execution} items={items} read={readContext} refresh={refreshContext} />
      <TraceDetails items={items} />
    </div>
  );
}
