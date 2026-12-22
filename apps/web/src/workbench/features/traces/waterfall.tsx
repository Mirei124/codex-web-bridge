import { Button } from "../../components/ui/button";
import {
  TraceLine,
  TraceEventKind,
  TraceCaption,
  TraceClock,
  TraceDescription,
  TraceListHeader,
  TraceDetailPanel,
  TraceStickyHeader,
  TimelineOverview,
  TimelineTrack,
  TimelineMarker,
  traceGrid,
} from "../../components/ui/trace";
import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent } from "react";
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
import { PanelHeader } from "../../components/ui/panel";
import type { TraceClient } from "./client";
import { ExecutionTraceDetails } from "./execution-details";
import { executionLabels } from "../execution-labels";
import { traceDuration } from "./details";

import { traceItemDuration } from "./timing";
import { timelineRows, traceMessageSummary, type TimedRow } from "./timeline-data";

function revealWithin(
  scroller: HTMLElement,
  target: HTMLElement,
  sticky?: HTMLElement | null,
  detailContent?: HTMLElement | null,
) {
  const viewport = scroller.getBoundingClientRect();
  const bounds = target.getBoundingClientRect();
  const top = Math.max(viewport.top, sticky?.getBoundingClientRect().bottom ?? viewport.top);
  const bottom = detailContent ? Math.max(bounds.bottom, detailContent.getBoundingClientRect().bottom) : bounds.bottom;
  const scale = scroller.offsetHeight ? viewport.height / scroller.offsetHeight : 1;
  if (bounds.top < top || (detailContent && bottom > viewport.bottom)) {
    scroller.scrollTop += (bounds.top - top) / (scale || 1);
  } else if (bottom > viewport.bottom) {
    scroller.scrollTop += (bottom - viewport.bottom) / (scale || 1);
  }
}

function revealHorizontal(scroller: HTMLElement, target: HTMLElement) {
  const viewport = scroller.getBoundingClientRect();
  const bounds = target.getBoundingClientRect();
  const scale = scroller.offsetWidth ? viewport.width / scroller.offsetWidth : 1;
  if (bounds.left < viewport.left) scroller.scrollLeft += (bounds.left - viewport.left) / (scale || 1);
  else if (bounds.right > viewport.right) scroller.scrollLeft += (bounds.right - viewport.right) / (scale || 1);
}

function isScrolling(overflow?: string) {
  return overflow === "auto" || overflow === "scroll" || overflow === "overlay";
}

// A Worker can have a second scrollable device pane around its conversation
// dock. Reveal inside the actual scrolling ancestors without moving the document.
function revealThroughAncestors(target: HTMLElement, from: HTMLElement | null, detailContent?: HTMLElement | null) {
  const document = target.ownerDocument;
  for (
    let scroller = from;
    scroller && scroller !== document.body && scroller !== document.documentElement;
    scroller = scroller.parentElement
  ) {
    const style = document.defaultView?.getComputedStyle(scroller);
    if (isScrolling(style?.overflowY)) {
      const sticky = scroller.matches(".conversation-trace-panel")
        ? scroller.querySelector<HTMLElement>("[data-slot=trace-timeline-heading]")
        : undefined;
      revealWithin(scroller, target, sticky, detailContent);
    }
    if (isScrolling(style?.overflowX)) revealHorizontal(scroller, target);
  }
}
function revealRow(list: HTMLElement, row: HTMLElement) {
  revealWithin(list, row, list.querySelector<HTMLElement>("[data-slot=trace-list-header]"));
  revealThroughAncestors(row, list.parentElement);
}
function revealDetailHeader(panel: HTMLElement) {
  const heading = panel.querySelector<HTMLElement>("[data-slot=trace-sticky-header]");
  if (!heading) return;
  const selected = panel.querySelector<HTMLElement>("[data-trace-selected]");
  const detailContent = selected?.querySelector<HTMLElement>("h4, h5, h6") ?? selected;
  revealThroughAncestors(heading, panel.parentElement, detailContent);
}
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
  const focusFrame = useRef<{ owner: Window; id: number }>(undefined);
  useEffect(
    () => () => {
      if (focusFrame.current) focusFrame.current.owner.cancelAnimationFrame(focusFrame.current.id);
    },
    [],
  );
  const revealKeyboardFocus = (event: FocusEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    const owner = target.ownerDocument.defaultView;
    if (
      !owner ||
      !target.matches(":focus-visible") ||
      !target.matches("[data-slot=trace-event-row], [data-slot=timeline-marker], [data-slot=timeline-order-marker]")
    )
      return;
    if (focusFrame.current) focusFrame.current.owner.cancelAnimationFrame(focusFrame.current.id);
    // The browser's native Tab scroll can finish after focusin and ignore sticky
    // headings. Recheck visible geometry once it has settled; never move focus.
    const id = owner.requestAnimationFrame(() => {
      focusFrame.current = undefined;
      if (
        !target.isConnected ||
        target.ownerDocument.activeElement !== target ||
        owner.getComputedStyle(target).visibility === "hidden"
      )
        return;
      if (list.current?.contains(target)) revealRow(list.current, target);
      else revealThroughAncestors(target, target.parentElement);
    });
    focusFrame.current = { owner, id };
  };
  useEffect(() => {
    if (!focusedEvent) return;
    select(focusedEvent);
    const button = list.current?.ownerDocument.getElementById(instance + focusedEvent);
    button?.focus({ preventScroll: true });
    if (button && list.current) revealRow(list.current, button);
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
        if (row && list.current) revealRow(list.current, row);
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
      const header = panel.querySelector<HTMLElement>("[data-slot=trace-sticky-header]");
      const headerHeight = header?.getBoundingClientRect().height ?? 0;
      const group = target.closest<HTMLElement>("[data-trace-request-group]");
      const anchor = group && group.getBoundingClientRect().height < panel.clientHeight - headerHeight ? group : target;
      panel.scrollTop += anchor.getBoundingClientRect().top - panel.getBoundingClientRect().top - headerHeight;
    } else panel.scrollTop = 0;
    revealDetailHeader(panel);
    if (list.current && panel.ownerDocument.defaultView?.getComputedStyle(list.current).visibility === "hidden") {
      panel.querySelector<HTMLElement>("[data-slot=trace-close]")?.focus({ preventScroll: true });
    }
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
    if (button && list.current) revealRow(list.current, button);
  };
  return (
    <section
      data-slot="timeline"
      className="flex min-w-0 flex-col gap-2"
      aria-label="公开事件时间线"
      onFocusCapture={revealKeyboardFocus}
    >
      {!!timed.length && (
        <>
          <div data-slot="timeline-axis" className="flex justify-between gap-2" aria-label="时间刻度">
            <time dateTime={new Date(first).toISOString()}>{new Date(first).toLocaleTimeString()}</time>
            <span>跨度 {traceDuration(last - first)}</span>
            <time dateTime={new Date(last).toISOString()}>{new Date(last).toLocaleTimeString()}</time>
          </div>
          <TimelineOverview aria-label="有记录的事件时间图">
            {timed.map((row) => (
              <TimelineTrack key={row.key}>
                <TimelineMarker
                  data-kind={row.item.kind}
                  series={row.item.kind === "reasoning" ? "two" : "one"}
                  observed={row.span.source.startsWith("观察")}
                  point={row.span.start === row.span.end}
                  data-source={row.span.source}
                  title={row.span.source}
                  aria-label={`定位第 ${row.round} 轮 ${row.label}`}
                  aria-pressed={selected === row.key}
                  start={scale(row.span.start)}
                  span={scale(row.span.end) - scale(row.span.start)}
                  onClick={() => locate(row.key)}
                />
              </TimelineTrack>
            ))}
          </TimelineOverview>
        </>
      )}
      <TraceDescription>
        时间图仅显示有记录的时点或区间。消息和交互的实际时间未记录时，按已存事件顺序排列。
      </TraceDescription>
      {rows.some((row) => row.sequence !== undefined) && (
        <div data-slot="timeline-order" className="flex gap-1 overflow-x-auto" aria-label="事件顺序（非时间）">
          {rows
            .filter((row) => row.sequence !== undefined)
            .map((row) => (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-slot="timeline-order-marker"
                key={row.key}
                className="max-w-32 shrink-0"
                data-kind={"item" in row ? row.item.kind : row.kind}
                aria-label={"按顺序定位第 " + row.round + " 轮 " + row.label}
                title={row.label}
                aria-pressed={selected === row.key}
                onClick={() => locate(row.key)}
              >
                <span className="truncate">{row.label}</span>
              </Button>
            ))}
        </div>
      )}
      <div
        data-slot="trace-split"
        className="group/trace-split relative grid min-w-0 grid-cols-1 data-[detail=true]:min-h-[var(--trace-detail-min-height)] @trace-wide/timeline:data-[detail=true]:grid-cols-[minmax(0,1fr)_minmax(0,0.75fr)]"
        data-detail={!!current || undefined}
      >
        <div
          data-slot="trace-event-list"
          className="min-w-0 max-h-[var(--trace-pane-max-height)] overflow-auto overscroll-contain group-data-[detail=true]/trace-split:invisible @trace-wide/timeline:group-data-[detail=true]/trace-split:visible"
          ref={list}
        >
          <TraceListHeader aria-hidden>
            <TraceClock>时间</TraceClock>
            <span>类型</span>
            <span>摘要</span>
            <span>耗时</span>
          </TraceListHeader>
          {rows.map((row) => (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-slot="trace-event-row"
              id={instance + row.key}
              key={row.key}
              className={`${traceGrid} w-full justify-items-start text-start group/color-row`}
              title={row.sequence === undefined ? "事件顺序未记录" : undefined}
              data-kind={"item" in row ? row.item.kind : row.kind}
              aria-label={`第 ${row.round} 轮 ${row.label}`}
              aria-pressed={selected === row.key}
              onClick={() => locate(row.key)}
            >
              {"item" in row && row.span !== undefined ? (
                <TraceClock asChild>
                  <time title={row.span.source} dateTime={new Date(row.span.start).toISOString()}>
                    {new Date(row.span.start).toLocaleTimeString()}
                  </time>
                </TraceClock>
              ) : (
                <TraceClock title="时间未记录">—</TraceClock>
              )}
              <TraceEventKind kind={"item" in row ? row.item.kind : row.kind}>{row.label}</TraceEventKind>
              <span data-slot="trace-event-summary" className="grid min-w-0 max-w-full">
                <TraceLine>
                  {"body" in row
                    ? row.key === row.execution.id + ":input"
                      ? traceMessageSummary(row.execution)
                      : row.body.replace(/\s+/g, " ").slice(0, 100)
                    : `第 ${row.round} 轮 · 尝试 ${row.item.attempt}`}
                </TraceLine>
                {row.key === row.execution.id + ":input" && (
                  <TraceCaption>
                    {executionLabels[row.execution.status]}
                    {pending.filter(
                      (request) => request.executionId === row.execution.id && request.state !== "resolved",
                    ).length > 0 &&
                      ` · 请求 ${pending.filter((request) => request.executionId === row.execution.id && request.state !== "resolved").length}`}
                    {title?.executionId === row.execution.id && !title.stopConfirmed && " · 名称辅助收尾待确认"}
                  </TraceCaption>
                )}
              </span>
              <span data-slot="trace-event-duration" className="flex min-w-0 flex-col items-start tabular-nums">
                {"item" in row && traceItemDuration(row.item) ? (
                  <>
                    <TraceLine>{traceDuration(traceItemDuration(row.item)!.duration)}</TraceLine>
                    <TraceCaption>{traceItemDuration(row.item)!.source}</TraceCaption>
                  </>
                ) : (
                  <TraceLine>未记录</TraceLine>
                )}
              </span>
            </Button>
          ))}
        </div>
        {current && (
          <TraceDetailPanel ref={detail} aria-label="本轮调用详情">
            <TraceStickyHeader>
              <PanelHeader
                actions={
                  <IconButton
                    label="关闭详情"
                    data-slot="trace-close"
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
            </TraceStickyHeader>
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
          </TraceDetailPanel>
        )}
      </div>
    </section>
  );
}
