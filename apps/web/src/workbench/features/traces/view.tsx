import { useEffect, useMemo, useSyncExternalStore } from "react";
import type {
  Agent,
  ConversationTitleGeneration,
  RuntimeTraceItem,
  StoredExecution,
  StoredPendingRequest,
} from "@cwb/runtime-core";
import { TraceClient, type TraceSource, type TraceState } from "./client";
import { Button } from "../../components/ui/button";
const empty: TraceState = { items: [], loading: false, hasMore: false, limited: false, availability: "unavailable" };
const noop = () => () => {};
export function useConversationTraces(source: TraceSource | undefined, conversationId: string, ready: boolean) {
  const client = useMemo(() => (source ? new TraceClient(source) : undefined), [source]);
  const state = useSyncExternalStore(client?.subscribe ?? noop, client?.getSnapshot ?? (() => empty));
  useEffect(() => {
    if (ready) void client?.open({ conversationId });
    else client?.close();
    return () => client?.close();
  }, [client, conversationId, ready]);
  return { state, client };
}
const mainLabels: Record<StoredExecution["status"], string> = {
  queued: "等待执行",
  running: "执行中",
  retrying: "重试中",
  completed: "完成",
  failed: "失败",
  cancelled: "取消",
  unknown: "待核对",
  paused: "暂停",
};
const titleDuration = (title: ConversationTitleGeneration) => {
  const start = Date.parse(title.startedAt),
    end = Date.parse(title.finishedAt ?? "");
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : undefined;
};
const statuses = { running: "进行中", completed: "完成", failed: "失败", unknown: "结果未确认" };
const duration = (value?: number) =>
  value === undefined ? "时长未提供" : value < 1000 ? `${Math.round(value)} ms` : `${(value / 1000).toFixed(2)} s`;
function timing(item: RuntimeTraceItem) {
  return item.timing
    ? `${item.timing.source === "engine" ? "引擎报告" : "观察区间"} · ${duration(item.timing.durationMs)}`
    : "时长未提供";
}
export function Effort({ agent, execution }: { agent: Agent; execution: StoredExecution }) {
  return (
    <span className="muted execution-effort">
      推理等级：{agent.engine === "codex" ? (execution.resolvedReasoningEffort ?? "未记录") : "引擎未提供"}
    </span>
  );
}
export function TraceDetails({ items }: { items: RuntimeTraceItem[] }) {
  return (
    <details className="trace-details">
      <summary>推理与工具 · {items.length} 项</summary>
      {!items.length && <p className="muted">暂无已读取的公开轨迹；可在轨迹页继续读取或核对，旧记录不会补造。</p>}
      {items.map((item) => (
        <details
          className="trace-item"
          key={JSON.stringify([item.attempt, item.nativeThreadId, item.nativeTurnId, item.itemId])}
        >
          <summary>
            尝试 {item.attempt} · {item.kind === "reasoning" ? "公开推理" : (item.name ?? item.toolKind ?? "工具")} ·{" "}
            {statuses[item.state]}
          </summary>
          <p className="muted">{timing(item)}</p>
          {item.text !== undefined && <pre tabIndex={0}>{item.text}</pre>}
          {item.input !== undefined && (
            <>
              <h4>输入摘要</h4>
              <pre tabIndex={0}>{item.input}</pre>
            </>
          )}
          {item.output !== undefined && (
            <>
              <h4>输出摘要</h4>
              <pre tabIndex={0}>{item.output}</pre>
            </>
          )}
          {item.kind === "tool" && item.input === undefined && item.output === undefined && (
            <p className="muted">此工具仅记录安全元数据。</p>
          )}
          {!!item.truncatedFields.length && <p className="muted">部分内容已省略：{item.truncatedFields.join("、")}</p>}
        </details>
      ))}
    </details>
  );
}
function interval(item: RuntimeTraceItem) {
  const window = item.timing?.observedWindow ?? (item.timing?.source === "observed" ? item.timing : undefined);
  if (!window?.startedAt || !window.finishedAt) return;
  const start = Date.parse(window.startedAt),
    end = Date.parse(window.finishedAt);
  return end >= start ? { start, end } : undefined;
}
export function TraceTimeline({
  executions,
  agent,
  state,
  pending,
  title,
  refresh,
  more,
}: {
  executions: StoredExecution[];
  agent: Agent;
  state: TraceState;
  pending: StoredPendingRequest[];
  title?: ConversationTitleGeneration;
  refresh(): void;
  more(): void;
}) {
  return (
    <div className="trace-timeline">
      <div className="trace-heading">
        <div>
          <h2>调用轨迹</h2>
          <p className="muted">条带只使用已记录的观察起止时间；引擎时长单独标注。未记录时间的项目不补画。</p>
        </div>
        <Button type="button" variant="outline" size="sm" disabled={state.loading} onClick={refresh}>
          只读刷新
        </Button>
      </div>
      {state.error && (
        <p role="alert" className="form-error">
          {state.error}
        </p>
      )}
      {state.limited && (
        <p role="status" className="muted">
          部分轨迹因记录或显示预算已省略。
        </p>
      )}
      {!executions.length && <p className="muted">发送第一条消息后，这里展示各轮公开轨迹。</p>}
      {executions.map((execution, index) => {
        const items = state.items
          .filter((row) => row.item.executionId === execution.id)
          .map((row) => row.item)
          .sort((a, b) => a.attempt - b.attempt || a.firstObservedAt.localeCompare(b.firstObservedAt));
        const intervals = items.map(interval).filter((value) => value !== undefined),
          start = Math.min(...intervals.map((value) => value.start)),
          end = Math.max(...intervals.map((value) => value.end)),
          span = Math.max(1, end - start);
        return (
          <section className="trace-round" key={execution.id}>
            <h3>第 {index + 1} 轮</h3>
            <div className="trace-round-meta">
              <span>主回合 · {mainLabels[execution.status]}</span>
              <Effort agent={agent} execution={execution} />
              <span className="muted">主回合总耗时未记录</span>
            </div>
            {intervals.length > 0 && (
              <p className="trace-axis muted">
                观察时间轴：{new Date(start).toLocaleTimeString()} — {new Date(end).toLocaleTimeString()}
              </p>
            )}
            <ol className="trace-rows">
              {items.map((item) => {
                const bounds = interval(item);
                return (
                  <li
                    className="trace-row"
                    key={JSON.stringify([item.attempt, item.nativeThreadId, item.nativeTurnId, item.itemId])}
                  >
                    <div>
                      <span>
                        尝试 {item.attempt} · {item.kind === "reasoning" ? "公开推理" : (item.name ?? item.toolKind)}
                      </span>
                      <small>
                        {statuses[item.state]} · {timing(item)}
                      </small>
                    </div>
                    <div className="trace-track" aria-hidden="true">
                      {bounds ? (
                        <span
                          className={`trace-bar trace-${item.state}`}
                          style={{
                            insetInlineStart: `${((bounds.start - start) / span) * 100}%`,
                            width: `${Math.max(0.6, ((bounds.end - bounds.start) / span) * 100)}%`,
                          }}
                        />
                      ) : (
                        <span className="trace-no-time">未提供起止时间</span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
            {pending
              .filter((request) => request.executionId === execution.id)
              .map((request) => (
                <p className="muted" key={String(request.requestId)}>
                  授权/提问 · {request.kind ?? "请求"} · {request.state} · 时间未记录
                </p>
              ))}
            {title?.executionId === execution.id && (
              <p className="trace-auxiliary">
                标题辅助调用（独立） · {title.state} · {title.finishedAt ? duration(titleDuration(title)) : "尚未结束"}
              </p>
            )}
            <TraceDetails items={items} />
          </section>
        );
      })}
      {state.loading && (
        <p role="status" className="muted">
          正在读取轨迹…
        </p>
      )}
      {state.hasMore && (
        <Button type="button" variant="outline" disabled={state.loading} onClick={more}>
          继续读取历史轨迹
        </Button>
      )}
    </div>
  );
}
