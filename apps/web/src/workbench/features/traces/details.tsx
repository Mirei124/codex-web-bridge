import { TraceBody, TraceDescription, TraceHeading, TraceSection, TraceTextBlock } from "../../components/ui/trace";
import { traceItemDuration } from "./timing";
import type { RuntimeTraceItem } from "@cwb/runtime-core";
export const traceDuration = (value?: number) =>
  value === undefined || !Number.isFinite(value) || value < 0
    ? "时长未记录"
    : value < 1000
      ? `${Math.round(value)} ms`
      : `${(value / 1000).toFixed(2)} s`;
const states = { running: "进行中", completed: "完成", failed: "失败", unknown: "结果未确认" };
export function RecordedTime({ label, value }: { label: string; value?: string }) {
  const date = value && Number.isFinite(Date.parse(value)) ? new Date(value) : undefined;
  return (
    <TraceDescription>
      {label}：
      {date ? <time dateTime={value}>{date.toLocaleString(undefined, { timeZoneName: "short" })}</time> : "未记录"}
    </TraceDescription>
  );
}
export const traceItemKey = (item: RuntimeTraceItem) =>
  JSON.stringify([item.executionId, item.attempt, item.nativeThreadId, item.nativeTurnId, item.itemId]);
export function TraceDetails({ items }: { items: RuntimeTraceItem[] }) {
  return (
    <TraceBody role="region" aria-label="公开推理与工具">
      <TraceHeading>公开推理与工具 · {items.length} 项</TraceHeading>
      {!items.length && <TraceDescription>暂无已读取的公开轨迹。</TraceDescription>}
      {items.map((item) => (
        <TraceSection key={traceItemKey(item)} data-trace-event={traceItemKey(item)}>
          <TraceHeading as="h5">
            尝试 {item.attempt} · {item.kind === "reasoning" ? "公开推理" : (item.name ?? item.toolKind ?? "工具")} ·{" "}
            {states[item.state]}
          </TraceHeading>
          <TraceDescription>
            {traceItemDuration(item)
              ? `${traceItemDuration(item)!.source} · ${traceDuration(traceItemDuration(item)!.duration)}`
              : "时长未记录"}
          </TraceDescription>
          <RecordedTime label="首次观察" value={item.firstObservedAt} />
          <RecordedTime label="最近观察" value={item.observedAt} />
          {item.timing && (
            <>
              <RecordedTime
                label={item.timing.source === "engine" ? "引擎开始" : "观察开始"}
                value={item.timing.startedAt}
              />
              <RecordedTime
                label={item.timing.source === "engine" ? "引擎结束" : "观察结束"}
                value={item.timing.finishedAt}
              />
              {item.timing.observedWindow && (
                <>
                  <RecordedTime label="观察窗口开始" value={item.timing.observedWindow.startedAt} />
                  <RecordedTime label="观察窗口结束" value={item.timing.observedWindow.finishedAt} />
                </>
              )}
            </>
          )}
          {item.text !== undefined && <TraceTextBlock>{item.text}</TraceTextBlock>}
          {item.toolKind === "command" && <TraceDescription>退出码：{item.exitCode ?? "未记录"}</TraceDescription>}
          {item.input !== undefined && (
            <>
              <TraceHeading as="h6">调用参数</TraceHeading>
              <TraceTextBlock>{item.input}</TraceTextBlock>
            </>
          )}
          {item.output !== undefined && (
            <>
              <TraceHeading as="h6">执行结果</TraceHeading>
              <TraceTextBlock>{item.output}</TraceTextBlock>
            </>
          )}
          {item.kind === "tool" && item.input === undefined && item.output === undefined && (
            <TraceDescription>此工具仅记录安全元数据。</TraceDescription>
          )}
          {!!item.truncatedFields.length && (
            <TraceDescription>部分内容已省略：{item.truncatedFields.join("、")}</TraceDescription>
          )}
        </TraceSection>
      ))}
    </TraceBody>
  );
}
