import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { RuntimeTraceItem, StoredExecution, StoredPendingRequest, StoredSteering } from "@cwb/runtime-core";
import { X } from "lucide-react";
import { IconButton } from "../../components/ui/icon-button";
import { PanelHeader } from "../../components/panel";
import { TraceDetails, traceDuration } from "./details";
import { traceExecutionInput } from "./execution-details";

function span(item: RuntimeTraceItem) {
  const start = Date.parse(item.timing?.startedAt ?? item.firstObservedAt);
  const end = item.timing?.finishedAt ? Date.parse(item.timing.finishedAt) : start;
  return { start, end: Number.isFinite(end) ? Math.max(start, end) : start };
}

type TimedRow = { key: string; round: number; label: string; item: RuntimeTraceItem; start: number; end: number };
type TextRow = { key: string; round: number; label: string; body: string; kind: "user" | "reply" | "interaction" };
function timelineRows(
  items: RuntimeTraceItem[],
  executions: StoredExecution[],
  pending: readonly StoredPendingRequest[],
  steering: readonly StoredSteering[],
) {
  const byExecution = new Map<string, RuntimeTraceItem[]>();
  for (const item of items) {
    const matches = byExecution.get(item.executionId);
    if (matches) matches.push(item);
    else byExecution.set(item.executionId, [item]);
  }
  return executions.flatMap<TimedRow | TextRow>((execution, index) => [
    {
      key: execution.id + ":input",
      round: index + 1,
      label: execution.origin || execution.cronSource ? "系统通知" : "用户输入",
      body: traceExecutionInput(execution),
      kind: "user" as const,
    },
    ...(byExecution.get(execution.id) ?? [])
      .map((item) => ({ item, ...span(item) }))
      .sort((a, b) => a.item.attempt - b.item.attempt || a.start - b.start)
      .map(({ item, start, end }) => ({
        key: JSON.stringify([item.executionId, item.attempt, item.nativeThreadId, item.nativeTurnId, item.itemId]),
        round: index + 1,
        label: item.kind === "reasoning" ? "公开推理" : (item.name ?? item.toolKind ?? "工具"),
        item,
        start,
        end,
      })),
    ...steering
      .filter((item) => item.executionId === execution.id)
      .map((item) => ({
        key: `${execution.id}:steering:${item.id}`,
        round: index + 1,
        label: "追加输入",
        body: item.input,
        kind: "user" as const,
      })),
    ...pending
      .filter((item) => item.executionId === execution.id)
      .map((item) => ({
        key: JSON.stringify([execution.id, "request", item.requestId]),
        round: index + 1,
        label: item.kind === "input" ? "提问" : "授权请求",
        kind: "interaction" as const,
        body: item.responseAccepted
          ? "回复已被接收"
          : item.state === "resolved"
            ? "请求已结束"
            : "查看会话中的请求状态",
      })),
    ...(execution.output === undefined
      ? []
      : [
          {
            key: execution.id + ":output",
            round: index + 1,
            label: "助手回复",
            body: execution.output,
            kind: "reply" as const,
          },
        ]),
  ]);
}

export function TraceWaterfall({
  items,
  executions,
  pending,
  steering,
  focusedEvent,
  renderRoundContext,
}: {
  items: RuntimeTraceItem[];
  executions: StoredExecution[];
  pending: readonly StoredPendingRequest[];
  steering: readonly StoredSteering[];
  focusedEvent?: string;
  renderRoundContext?(execution: StoredExecution, attempt?: number): ReactNode;
}) {
  const [selected, select] = useState(focusedEvent);
  const list = useRef<HTMLDivElement>(null);
  const instance = useId();
  useEffect(() => {
    if (!focusedEvent) return;
    const button = list.current?.ownerDocument.getElementById(instance + focusedEvent);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView?.({ block: "nearest" });
  }, [focusedEvent, instance]);
  const rows = timelineRows(items, executions, pending, steering);
  if (!rows.length) return null;
  const timed = rows.filter((row): row is TimedRow => "start" in row && Number.isFinite(row.start));
  const first = timed.reduce((earliest, row) => Math.min(earliest, row.start), Infinity);
  const last = timed.reduce((latest, row) => Math.max(latest, row.end), first);
  const scale = (time: number) => ((time - first) / Math.max(1, last - first)) * 100;
  const current = rows.find((row) => row.key === selected);
  return (
    <section className="trace-waterfall" aria-label="公开事件时间线">
      {!!timed.length && (
        <>
          <div className="trace-waterfall-axis" aria-label="时间刻度">
            <time dateTime={new Date(first).toISOString()}>{new Date(first).toLocaleTimeString()}</time>
            <span>跨度 {traceDuration(last - first)}</span>
            <time dateTime={new Date(last).toISOString()}>{new Date(last).toLocaleTimeString()}</time>
          </div>
          <div className="trace-waterfall-overview" aria-label="有记录的事件时间图">
            {timed.map((row) => (
              <div className="trace-waterfall-track" key={row.key}>
                <button
                  type="button"
                  data-kind={row.item.kind}
                  aria-label={`定位第 ${row.round} 轮 ${row.label}`}
                  aria-pressed={selected === row.key}
                  style={{
                    left: `min(${scale(row.start)}%, calc(100% - 12px))`,
                    width: scale(row.end) - scale(row.start) + "%",
                  }}
                  onClick={() => {
                    select(row.key);
                    const button = list.current?.ownerDocument.getElementById(instance + row.key);
                    button?.focus({ preventScroll: true });
                    button?.scrollIntoView?.({ block: "nearest" });
                  }}
                />
              </div>
            ))}
          </div>
        </>
      )}
      <div className="trace-waterfall-columns" data-detail={!!current || undefined}>
        <div className="trace-waterfall-list" ref={list}>
          <div className="trace-waterfall-labels" aria-hidden>
            <span className="trace-row-clock">时间</span>
            <span>类型</span>
            <span>摘要</span>
            <span>耗时</span>
          </div>
          {rows.map((row) => (
            <button
              type="button"
              id={instance + row.key}
              key={row.key}
              data-kind={"item" in row ? row.item.kind : row.kind}
              aria-label={`第 ${row.round} 轮 ${row.label}`}
              aria-pressed={selected === row.key}
              onClick={() => select(row.key)}
            >
              {"start" in row && Number.isFinite(row.start) ? (
                <time className="trace-row-clock" dateTime={new Date(row.start).toISOString()}>
                  {new Date(row.start).toLocaleTimeString()}
                </time>
              ) : (
                <span className="trace-row-clock" title="时间未记录">
                  —
                </span>
              )}
              <span className="trace-row-kind">{row.label}</span>
              <span className="trace-row-summary">
                {"body" in row
                  ? row.body.replace(/\s+/g, " ").slice(0, 100)
                  : `第 ${row.round} 轮 · 尝试 ${row.item.attempt}`}
              </span>
              <span title={!("item" in row) ? "耗时未记录" : undefined}>
                {"item" in row ? traceDuration(row.item.timing?.durationMs) : "—"}
              </span>
            </button>
          ))}
        </div>
        {current && (
          <aside className="trace-waterfall-detail" aria-label="事件详情">
            <PanelHeader actions={<IconButton label="关闭详情" icon={<X />} onClick={() => select(undefined)} />}>
              <h3>事件详情</h3>
            </PanelHeader>
            {"item" in current ? (
              <>
                <TraceDetails items={[current.item]} />
                {executions[current.round - 1] &&
                  renderRoundContext?.(executions[current.round - 1]!, current.item.attempt)}
              </>
            ) : (
              <>
                <h4>{current.label}</h4>
                <pre tabIndex={0}>{current.body}</pre>
                {current.kind !== "interaction" &&
                  executions[current.round - 1] &&
                  renderRoundContext?.(executions[current.round - 1]!)}
              </>
            )}
          </aside>
        )}
      </div>
    </section>
  );
}
