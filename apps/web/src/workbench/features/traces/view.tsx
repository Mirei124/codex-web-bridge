import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type {
  Agent,
  ConversationTitleGeneration,
  StoredExecution,
  StoredPendingRequest,
  StoredSteering,
} from "@cwb/runtime-core";
import { TraceClient, type TraceSource, type TraceState } from "./client";
import { PanelHeader } from "../../components/panel";
import { Button } from "../../components/ui/button";
import { ChevronDown, ChevronRight } from "lucide-react";
import { executionLabels } from "../execution-labels";
import { ExecutionTraceDetails, traceMessageSummary } from "./execution-details";
import { TraceWaterfall } from "./waterfall";
import "./view.css";
export { TraceDetails } from "./details";
const empty: TraceState = { items: [], loading: false, hasMore: false, limited: false, availability: "unavailable" };
const noop = () => () => {};
export function useConversationTraces(
  source: TraceSource | undefined,
  conversationId: string,
  ready: boolean,
  executionId?: string,
) {
  const client = useMemo(() => (source ? new TraceClient(source) : undefined), [source]);
  const state = useSyncExternalStore(client?.subscribe ?? noop, client?.getSnapshot ?? (() => empty));
  useEffect(() => {
    if (ready) void client?.open({ conversationId, ...(executionId ? { executionId } : {}) });
    else client?.close();
    return () => client?.close();
  }, [client, conversationId, ready, executionId]);
  return { state, client };
}
export function TraceTimeline({
  label = "调用轨迹",
  executions,
  state,
  pending,
  title,
  steering = [],
  focusedEvent,
  refresh,
  more,
}: {
  executions: StoredExecution[];
  agent: Agent;
  state: TraceState;
  label?: string;
  pending: StoredPendingRequest[];
  title?: ConversationTitleGeneration;
  steering?: readonly StoredSteering[];
  focusedEvent?: string;
  refresh(): void;
  more(): void;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const outstanding = pending.filter((request) => request.state !== "resolved").length;
  return (
    <section className="execution-trace-list" aria-label={label}>
      <PanelHeader
        className="execution-trace-heading"
        actions={
          <Button type="button" variant="outline" size="sm" disabled={state.loading} onClick={refresh}>
            只读刷新
          </Button>
        }
      >
        <h2>调用轨迹</h2>
      </PanelHeader>
      {state.error && (
        <p role="alert" className="execution-trace-error">
          {state.error}
        </p>
      )}
      {state.limited && <p role="status">部分轨迹因记录或显示预算已省略。</p>}
      {state.availability === "unavailable" && <p>公开轨迹暂不可用。</p>}
      {outstanding > 0 && <p role="status">有 {outstanding} 个授权或提问待处理，可在会话工作区查看。</p>}
      {!executions.length && <p>发送第一条消息后，这里展示各轮公开轨迹。</p>}
      <TraceWaterfall
        executions={executions}
        items={state.items.map(({ item }) => item)}
        pending={pending}
        steering={steering}
        focusedEvent={focusedEvent}
      />
      <div>
        {executions.map((execution) => {
          const items = state.items
            .filter((row) => row.item.executionId === execution.id)
            .map((row) => row.item)
            .sort((a, b) => a.attempt - b.attempt || a.firstObservedAt.localeCompare(b.firstObservedAt));
          const requests = pending.filter(
            (request) => request.executionId === execution.id && request.state !== "resolved",
          );
          const auxiliary = title?.executionId === execution.id && !title.stopConfirmed;
          return (
            <section key={execution.id} className="execution-trace-entry">
              <Button
                type="button"
                variant="ghost"
                className="execution-trace-round-toggle"
                aria-expanded={expanded.has(execution.id)}
                onClick={() =>
                  setExpanded((prior) => {
                    const next = new Set(prior);
                    if (next.has(execution.id)) next.delete(execution.id);
                    else next.add(execution.id);
                    return next;
                  })
                }
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    event.currentTarget.click();
                  }
                }}
              >
                {expanded.has(execution.id) ? <ChevronDown /> : <ChevronRight />}
                <span>{traceMessageSummary(execution)}</span>
                <span className="execution-trace-state">
                  {executionLabels[execution.status]}
                  {requests.length ? ` · 请求 ${requests.length}` : ""}
                  {auxiliary ? " · 名称辅助收尾待确认" : ""}
                </span>
              </Button>
              {expanded.has(execution.id) && (
                <ExecutionTraceDetails
                  execution={execution}
                  items={items}
                  steering={steering}
                  pending={pending}
                  title={title}
                />
              )}
            </section>
          );
        })}
      </div>
      {state.loading && <p role="status">正在读取轨迹…</p>}
      {state.hasMore && (
        <Button type="button" variant="outline" disabled={state.loading} onClick={more}>
          继续读取历史轨迹
        </Button>
      )}
    </section>
  );
}
