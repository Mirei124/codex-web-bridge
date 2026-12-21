import { colorClasses } from "../../components/ui/color-classes";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type {
  ConversationTitleGeneration,
  RuntimeTraceItem,
  StoredExecution,
  StoredPendingRequest,
  StoredSteering,
  TraceActivity,
} from "@cwb/runtime-core";
import { X } from "lucide-react";
import { IconButton } from "../../components/ui/icon-button";
import { PanelHeader } from "../../components/panel";
import type { TraceClient } from "./client";
import { ExecutionTraceDetails } from "./execution-details";
import { executionLabels } from "../execution-labels";
import { traceDuration } from "./details";

import { traceItemDuration } from "./timing";
import { timelineRows, traceMessageSummary, type TimedRow } from "./timeline-data";

export function TraceWaterfall({
  items,
  executions,
  pending,
  steering,
  activity = [],
  focusedEvent,
  title,
  readContext,
  refreshContext = 0,
}: {
  items: RuntimeTraceItem[];
  executions: StoredExecution[];
  pending: readonly StoredPendingRequest[];
  steering: readonly StoredSteering[];
  activity?: readonly TraceActivity[];
  focusedEvent?: string;
  title?: ConversationTitleGeneration;
  readContext?: TraceClient["readContext"];
  refreshContext?: number;
}) {
  const [selected, select] = useState(focusedEvent);
  const [location, setLocation] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLElement>(null);
  const instance = useId();
  const restoreFocus = useRef<string>(undefined);
  useEffect(() => {
    if (!focusedEvent) return;
    select(focusedEvent);
    const button = list.current?.ownerDocument.getElementById(instance + focusedEvent);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView?.({ block: "nearest" });
  }, [focusedEvent, instance]);
  const rows = timelineRows(
    items,
    executions.filter((execution) => execution.attempts > 0),
    pending,
    steering,
    activity,
  );
  const current = rows.find((row) => row.key === selected);
  useLayoutEffect(() => {
    if (!selected) {
      if (restoreFocus.current) {
        const row = list.current?.ownerDocument.getElementById(instance + restoreFocus.current);
        row?.focus({ preventScroll: true });
        row?.scrollIntoView?.({ block: "nearest" });
        restoreFocus.current = undefined;
      }
      return;
    }
    const panel = detail.current;
    if (!panel) return;
    const target = Array.from(panel.querySelectorAll<HTMLElement>("[data-trace-event]")).find(
      (value) => value.dataset.traceEvent === selected,
    );
    panel.querySelectorAll("[data-trace-selected]").forEach((value) => {
      value.removeAttribute("data-trace-selected");
    });
    if (target) {
      target.dataset.traceSelected = "true";
      const headerHeight = panel.querySelector(".panel-header")?.getBoundingClientRect().height ?? 0;
      const group = target.closest<HTMLElement>("[data-trace-request-group]");
      const anchor = group && group.getBoundingClientRect().height < panel.clientHeight - headerHeight ? group : target;
      panel.scrollTop += anchor.getBoundingClientRect().top - panel.getBoundingClientRect().top - headerHeight - 8;
    } else panel.scrollTop = 0;
    const bounds = panel.getBoundingClientRect();
    if (bounds.top < 0 || bounds.top + 70 > (panel.ownerDocument.defaultView?.innerHeight ?? Infinity))
      panel.scrollIntoView?.({ block: "start" });
  }, [selected, current?.key, instance, location]);
  if (!rows.length) return null;
  const timed = rows.filter(
    (row): row is TimedRow & { span: NonNullable<TimedRow["span"]> } => "item" in row && row.span !== undefined,
  );
  const first = timed.reduce((earliest, row) => Math.min(earliest, row.span.start), Infinity);
  const last = timed.reduce((latest, row) => Math.max(latest, row.span.end), first);
  const scale = (time: number) => ((time - first) / Math.max(1, last - first)) * 100;
  const locate = (key: string) => {
    select(key);
    setLocation((value) => value + 1);
    const button = list.current?.ownerDocument.getElementById(instance + key);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView?.({ block: "nearest" });
  };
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
                  className={row.item.kind === "reasoning" ? colorClasses.chartSeriesTwo : colorClasses.chartSeriesOne}
                  data-observed={row.span.source.startsWith("观察") || undefined}
                  data-point={row.span.start === row.span.end || undefined}
                  data-source={row.span.source}
                  title={row.span.source}
                  aria-label={`定位第 ${row.round} 轮 ${row.label}`}
                  aria-pressed={selected === row.key}
                  style={{
                    left: `min(${scale(row.span.start)}%, calc(100% - 12px))`,
                    width: scale(row.span.end) - scale(row.span.start) + "%",
                  }}
                  onClick={() => locate(row.key)}
                />
              </div>
            ))}
          </div>
        </>
      )}
      <p className="trace-order-note">
        时间图仅显示有记录的时点或区间。消息和交互的实际时间未记录时，按已存事件顺序排列。
      </p>
      {rows.some((row) => row.sequence !== undefined) && (
        <div className="trace-order-strip" aria-label="事件顺序（非时间）">
          {rows
            .filter((row) => row.sequence !== undefined)
            .map((row) => (
              <button
                type="button"
                key={row.key}
                className={colorClasses.pressed}
                data-kind={"item" in row ? row.item.kind : row.kind}
                aria-label={"按顺序定位第 " + row.round + " 轮 " + row.label}
                title={row.label}
                aria-pressed={selected === row.key}
                onClick={() => locate(row.key)}
              >
                {row.label}
              </button>
            ))}
        </div>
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
              className={colorClasses.interactiveRow}
              title={row.sequence === undefined ? "事件顺序未记录" : undefined}
              data-kind={"item" in row ? row.item.kind : row.kind}
              aria-label={`第 ${row.round} 轮 ${row.label}`}
              aria-pressed={selected === row.key}
              onClick={() => locate(row.key)}
            >
              {"item" in row && row.span !== undefined ? (
                <time
                  title={row.span.source}
                  className="trace-row-clock"
                  dateTime={new Date(row.span.start).toISOString()}
                >
                  {new Date(row.span.start).toLocaleTimeString()}
                </time>
              ) : (
                <span className="trace-row-clock" title="时间未记录">
                  —
                </span>
              )}
              <span
                className={`trace-row-kind ${"item" in row ? colorClasses.chartLabel : row.kind === "reply" ? colorClasses.mutedLabel : row.kind === "interaction" ? colorClasses.emphasisLabel : ""}`}
              >
                {row.label}
              </span>
              <span className="trace-row-summary">
                <span>
                  {"body" in row
                    ? row.key === row.execution.id + ":input"
                      ? traceMessageSummary(row.execution)
                      : row.body.replace(/\s+/g, " ").slice(0, 100)
                    : `第 ${row.round} 轮 · 尝试 ${row.item.attempt}`}
                </span>
                {row.key === row.execution.id + ":input" && (
                  <small className="trace-row-risk">
                    {executionLabels[row.execution.status]}
                    {pending.filter(
                      (request) => request.executionId === row.execution.id && request.state !== "resolved",
                    ).length > 0 &&
                      ` · 请求 ${pending.filter((request) => request.executionId === row.execution.id && request.state !== "resolved").length}`}
                    {title?.executionId === row.execution.id && !title.stopConfirmed && " · 名称辅助收尾待确认"}
                  </small>
                )}
              </span>
              <span className="trace-row-duration">
                {"item" in row && traceItemDuration(row.item) ? (
                  <>
                    {traceDuration(traceItemDuration(row.item)!.duration)}
                    <small>{traceItemDuration(row.item)!.source}</small>
                  </>
                ) : (
                  "未记录"
                )}
              </span>
            </button>
          ))}
        </div>
        {current && (
          <aside
            ref={detail}
            className={`trace-waterfall-detail ${colorClasses.selectedDescendant}`}
            aria-label="本轮调用详情"
          >
            <PanelHeader
              actions={
                <IconButton
                  label="关闭详情"
                  icon={<X />}
                  onClick={() => {
                    restoreFocus.current = current.key;
                    select(undefined);
                  }}
                />
              }
            >
              <h3>第 {current.round} 轮调用详情</h3>
            </PanelHeader>
            <ExecutionTraceDetails
              execution={current.execution}
              items={items
                .filter((item) => item.executionId === current.execution.id)
                .sort((a, b) => a.attempt - b.attempt || a.firstObservedAt.localeCompare(b.firstObservedAt))}
              steering={steering}
              events={rows.filter((row) => row.execution.id === current.execution.id)}
              title={title}
              readContext={readContext}
              refreshContext={refreshContext}
              selectedKey={current.key}
              initialAttempt={current.attempt}
            />
          </aside>
        )}
      </div>
    </section>
  );
}
