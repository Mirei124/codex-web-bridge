import { useEffect, useMemo, useSyncExternalStore } from "react";
import type {
  Agent,
  ConversationTitleGeneration,
  StoredExecution,
  StoredPendingRequest,
  StoredSteering,
} from "@cwb/runtime-core";
import { TraceClient, type TraceSource, type TraceState } from "./client";
import Button from "@douyinfe/semi-ui/lib/es/button";
import Collapse from "@douyinfe/semi-ui/lib/es/collapse";
import { IconChevronDown, IconChevronRight } from "@douyinfe/semi-icons";
import { executionLabels } from "../execution-labels";
import { ExecutionTraceDetails, traceMessageSummary } from "./execution-details";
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
  refresh(): void;
  more(): void;
}) {
  const outstanding = pending.filter((request) => request.state !== "resolved").length;
  return (
    <section className="execution-trace-list" aria-label={label}>
      <div className="execution-trace-heading">
        <h2>调用轨迹</h2>
        <Button
          htmlType="button"
          type="tertiary"
          theme="outline"
          size="small"
          disabled={state.loading}
          onClick={refresh}
        >
          只读刷新
        </Button>
      </div>
      {state.error && (
        <p role="alert" className="execution-trace-error">
          {state.error}
        </p>
      )}
      {state.limited && <p role="status">部分轨迹因记录或显示预算已省略。</p>}
      {state.availability === "unavailable" && <p>公开轨迹暂不可用。</p>}
      {outstanding > 0 && <p role="status">有 {outstanding} 个授权或提问待处理，可在会话工作区查看。</p>}
      {!executions.length && <p>发送第一条消息后，这里展示各轮公开轨迹。</p>}
      <Collapse
        expandIconPosition="left"
        motion={false}
        lazyRender
        keepDOM={false}
        expandIcon={<IconChevronRight aria-hidden />}
        collapseIcon={<IconChevronDown aria-hidden />}
      >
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
            <Collapse.Panel
              key={execution.id}
              itemKey={execution.id}
              className="execution-trace-entry"
              header={traceMessageSummary(execution)}
              extra={
                <span className="execution-trace-state">
                  {executionLabels[execution.status]}
                  {requests.length ? ` · 请求 ${requests.length}` : ""}
                  {auxiliary ? " · 名称辅助收尾待确认" : ""}
                </span>
              }
            >
              <ExecutionTraceDetails
                execution={execution}
                items={items}
                steering={steering}
                pending={pending}
                title={title}
              />
            </Collapse.Panel>
          );
        })}
      </Collapse>
      {state.loading && <p role="status">正在读取轨迹…</p>}
      {state.hasMore && (
        <Button htmlType="button" type="tertiary" theme="outline" disabled={state.loading} onClick={more}>
          继续读取历史轨迹
        </Button>
      )}
    </section>
  );
}
