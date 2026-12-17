import { useState } from "react";
import type { RuntimeTraceItem, StoredExecution } from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { TraceDetails, traceDuration } from "./details";
import { traceExecutionInput } from "./execution-details";

function span(item: RuntimeTraceItem) {
  const start = Date.parse(item.timing?.startedAt ?? item.firstObservedAt);
  const end = item.timing?.finishedAt ? Date.parse(item.timing.finishedAt) : start;
  return { start, end: Number.isFinite(end) ? Math.max(start, end) : start };
}

export function TraceWaterfall({ items, executions }: { items: RuntimeTraceItem[]; executions: StoredExecution[] }) {
  const [selected, select] = useState<string>();
  const rows = items
    .map((item) => ({
      key: JSON.stringify([item.executionId, item.attempt, item.nativeThreadId, item.nativeTurnId, item.itemId]),
      item,
      ...span(item),
    }))
    .filter((row) => Number.isFinite(row.start))
    .sort((a, b) => a.start - b.start);
  const messages = executions.flatMap((execution) => [
    {
      key: execution.id + ":input",
      label: execution.origin ? "系统通知" : "用户输入",
      body: traceExecutionInput(execution),
    },
    ...(execution.output === undefined
      ? []
      : [{ key: execution.id + ":output", label: "助手回复", body: execution.output }]),
  ]);
  if (!rows.length && !messages.length) return null;
  const first = rows[0]?.start ?? 0;
  const last = rows.reduce((latest, row) => Math.max(latest, row.end), first);
  const scale = (time: number) => ((time - first) / Math.max(1, last - first)) * 100;
  const current = rows.find((row) => row.key === selected);
  const message = messages.find((item) => item.key === selected);
  const title = (item: RuntimeTraceItem) =>
    item.kind === "reasoning" ? "公开推理" : (item.name ?? item.toolKind ?? "工具");
  return (
    <section className="trace-waterfall" aria-label="公开事件时间线">
      {!!rows.length && (
        <div className="trace-waterfall-axis" aria-label="时间刻度">
          <time dateTime={new Date(first).toISOString()}>{new Date(first).toLocaleTimeString()}</time>
          <span>跨度 {traceDuration(last - first)}</span>
        </div>
      )}
      <div className="trace-waterfall-columns" data-detail={!!(current || message) || undefined}>
        <div className="trace-waterfall-list">
          {rows.map((row) => (
            <button type="button" key={row.key} aria-pressed={selected === row.key} onClick={() => select(row.key)}>
              <span>
                {title(row.item)} · 尝试 {row.item.attempt}
              </span>
              <span className="trace-waterfall-track">
                <i
                  data-kind={row.item.kind}
                  style={{ left: scale(row.start) + "%", width: scale(row.end) - scale(row.start) + "%" }}
                />
              </span>
              <span>{traceDuration(row.item.timing?.durationMs)}</span>
            </button>
          ))}
          {messages.map((entry) => (
            <button
              type="button"
              key={entry.key}
              aria-label={entry.label}
              aria-pressed={selected === entry.key}
              onClick={() => select(entry.key)}
            >
              <span>{entry.label}</span>
              <span className="trace-row-summary">{entry.body.replace(/\s+/g, " ").slice(0, 100)}</span>
              <span>时间未记录</span>
            </button>
          ))}
        </div>
        {(current || message) && (
          <aside className="trace-waterfall-detail" aria-label="事件详情">
            <Button type="button" size="sm" variant="ghost" onClick={() => select(undefined)}>
              关闭详情
            </Button>
            {current ? (
              <TraceDetails items={[current.item]} />
            ) : (
              <>
                <h4>{message?.label}</h4>
                <pre tabIndex={0}>{message?.body}</pre>
              </>
            )}
          </aside>
        )}
      </div>
    </section>
  );
}
