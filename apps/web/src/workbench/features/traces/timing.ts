import type { RuntimeTraceItem } from "@cwb/runtime-core";
const time = (value?: string) => {
  const parsed = value === undefined ? NaN : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};
export function traceSpan(item: RuntimeTraceItem) {
  const timing = item.timing;
  const window = timing?.observedWindow;
  const pair = (start?: string, end?: string) => {
    const first = time(start),
      last = time(end);
    return first !== undefined && last !== undefined && last >= first ? { start: first, end: last } : undefined;
  };
  const explicit = pair(timing?.startedAt, timing?.finishedAt);
  const observed = pair(window?.startedAt, window?.finishedAt);
  if (explicit) return { ...explicit, source: timing?.source === "engine" ? "引擎起止" : "观察区间" };
  if (observed) return { ...observed, source: "观察窗口" };
  const start = time(timing?.startedAt) ?? time(window?.startedAt) ?? time(item.firstObservedAt);
  return start === undefined
    ? undefined
    : {
        start,
        end: start,
        source: time(timing?.startedAt) !== undefined && timing?.source === "engine" ? "引擎开始" : "观察时点",
      };
}
export function traceItemDuration(item: RuntimeTraceItem) {
  const timing = item.timing;
  const duration = timing?.durationMs;
  if (typeof duration === "number" && Number.isFinite(duration) && duration >= 0 && duration <= 7 * 86400000)
    return { duration, source: timing?.source === "engine" ? "引擎报告" : "观察区间" };
  const start = time(timing?.startedAt),
    end = time(timing?.finishedAt);
  if (start !== undefined && end !== undefined && end >= start)
    return { duration: end - start, source: timing?.source === "engine" ? "引擎起止" : "观察区间" };
}
