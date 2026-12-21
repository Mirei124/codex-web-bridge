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
import { IconButton } from "../../components/ui/icon-button";
import { Button } from "../../components/ui/button";
import { RefreshCw } from "lucide-react";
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
  readContext,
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
  readContext?: TraceClient["readContext"];
  refresh(): void;
  more(): void;
}) {
  const [refreshContext, setRefreshContext] = useState(0);
  const started = executions.filter((execution) => execution.attempts > 0);
  const outstanding = pending.filter((request) => request.state !== "resolved").length;
  return (
    <section className="execution-trace-list" aria-label={label}>
      <PanelHeader
        className="execution-trace-heading"
        actions={
          <IconButton
            icon={<RefreshCw />}
            label="只读刷新"
            disabled={state.loading}
            onClick={() => {
              setRefreshContext((value) => value + 1);
              refresh();
            }}
          />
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
      {state.availability === "unavailable" && <p>暂无公开推理或工具调用记录。</p>}
      {outstanding > 0 && <p role="status">有 {outstanding} 个授权或提问待处理，可在会话工作区查看。</p>}
      {!started.length && <p>发送第一条消息后，这里展示各轮公开轨迹。</p>}
      <TraceWaterfall
        executions={started}
        activity={state.activity}
        items={state.items.map(({ item }) => item)}
        pending={pending}
        steering={steering}
        focusedEvent={focusedEvent}
        title={title}
        readContext={readContext}
        refreshContext={refreshContext}
      />
      {state.loading && <p role="status">正在读取轨迹…</p>}
      {state.hasMore && (
        <Button type="button" variant="outline" disabled={state.loading} onClick={more}>
          继续读取历史轨迹
        </Button>
      )}
    </section>
  );
}
