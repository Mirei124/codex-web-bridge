import { useId, useState } from "react";
import type { DesktopBridge, RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { StoredExecution, StoredPendingRequest } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { Label } from "../components/ui/label";
import { requestKind } from "./request-kind";
import { PendingRequest } from "./requests";
import { useAction } from "../use-workbench";

const categories = {
  all: "全部",
  approval: "待批准",
  input: "待回答",
  submitted: "已发送待确认",
  review: "需核对",
} as const;
type Category = keyof typeof categories;
function category(request: StoredPendingRequest): Category {
  if (request.state === "unknown" || request.attempt === undefined || !request.nativeTurnId) return "review";
  if (request.state === "responding" || request.state === "submitted") return "submitted";
  return requestKind(request) ?? "review";
}
export function AuthorizationPage({
  bridge,
  snapshot,
  ready,
  onRefresh,
  onOpenConversation,
  remoteConflicts = [],
}: {
  bridge: DesktopBridge;
  snapshot: RuntimeSnapshot;
  ready: boolean;
  onRefresh: () => void;
  remoteConflicts?: Array<{ id: string; label: string; open: () => void }>;
  onOpenConversation: (conversationId: string) => void;
}) {
  const [agentFilter, setAgentFilter] = useState("all");
  const [stateFilter, setStateFilter] = useState<Category>("all");
  const id = useId();
  const entries = snapshot.pending
    .filter((item) => item.state !== "resolved")
    .map((request) => {
      const conversation = snapshot.conversations.find((item) => item.id === request.conversationId);
      const agent = snapshot.agents.find((item) => item.id === conversation?.agentId);
      return {
        request,
        conversation,
        agent,
        category: category(request),
        execution: snapshot.executions.find((item) => item.id === request.executionId),
      };
    });
  const visible = entries.filter(
    (item) =>
      (agentFilter === "all" || item.agent?.id === agentFilter) &&
      (stateFilter === "all" || item.category === stateFilter),
  );
  return (
    <section className="authorization-page">
      <header className="workspace-header">
        <div>
          <h1>授权管理</h1>
          <p>集中处理所有 Agent 的授权与回答</p>
        </div>
        <Button type="button" variant="outline" onClick={onRefresh}>
          刷新请求
        </Button>
      </header>
      <div className="authorization-content">
        {[
          ...snapshot.executions
            .filter((item) => item.status === "configuration-blocked")
            .map((item) => ({
              id: item.id,
              label: item.input,
              open: () => onOpenConversation(item.conversationId),
            })),
          ...remoteConflicts,
        ].map((item) => (
          <div key={item.id} className="connection-banner">
            <p>待修正配置 · {item.label}</p>
            <Button type="button" onClick={item.open}>
              打开原会话
            </Button>
          </div>
        ))}

        <p className="authorization-scope">当前仅支持单次原生审批。本会话、永久授权和撤销管理尚未接入。</p>
        <search>
          <form className="authorization-filters" aria-label="筛选请求" onSubmit={(event) => event.preventDefault()}>
            <div className="field">
              <Label htmlFor={`${id}-agent`}>按 Agent 筛选</Label>
              <select
                id={`${id}-agent`}
                name="agent"
                value={agentFilter}
                onChange={(event) => setAgentFilter(event.target.value)}
              >
                <option value="all">所有 Agent</option>
                {snapshot.agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name ?? agent.id}
                  </option>
                ))}
              </select>
            </div>
            <fieldset>
              <legend>请求状态</legend>
              <div className="authorization-state-filters">
                {(Object.keys(categories) as Category[]).map((value) => (
                  <label key={value} className={stateFilter === value ? "selected" : ""}>
                    <input
                      type="radio"
                      name="request-state"
                      value={value}
                      checked={stateFilter === value}
                      onChange={() => setStateFilter(value)}
                    />
                    {categories[value]}
                  </label>
                ))}
              </div>
            </fieldset>
          </form>
        </search>
        <p className="authorization-count" role="status">
          {visible.length} 项请求{agentFilter !== "all" || stateFilter !== "all" ? "符合筛选条件" : "待处理"}
        </p>
        {entries.length === 0 ? (
          <div className="authorization-empty">
            <h2>暂时没有待处理请求</h2>
            <p>Agent 需要授权或回答时会显示在这里。</p>
          </div>
        ) : (
          <>
            {visible.length === 0 && (
              <div className="authorization-empty">
                <h2>没有符合条件的请求</h2>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setAgentFilter("all");
                    setStateFilter("all");
                  }}
                >
                  清除筛选
                </Button>
              </div>
            )}
            <ul className="authorization-list">
              {entries.map(({ request, agent, conversation, category: kind, execution }) => {
                const shown = visible.some((item) => item.request === request);
                return (
                  <li
                    hidden={!shown}
                    key={`${request.executionId}-${request.attempt}-${request.nativeTurnId}-${typeof request.requestId}-${request.requestId}`}
                  >
                    <header className="authorization-request-heading">
                      <div>
                        <h2>{agent?.name ?? agent?.id ?? "未知 Agent"}</h2>
                        <p>{conversation?.title ?? "会话"}</p>
                      </div>
                      <span className="authorization-request-state">
                        {request.state === "responding" ? "正在发送" : categories[kind]}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={!conversation}
                        onClick={() => onOpenConversation(request.conversationId)}
                      >
                        查看会话
                      </Button>
                    </header>
                    <PendingRequest bridge={bridge} request={request} disabled={!ready} />
                    {kind === "review" && execution && (
                      <ReviewExecution
                        bridge={bridge}
                        execution={execution}
                        ready={ready}
                        canReconcile={
                          !!snapshot.engines.find((value) => value.id === agent?.engine)?.readOnlyReconciliation
                        }
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
function ReviewExecution({
  bridge,
  execution,
  ready,
  canReconcile,
}: {
  bridge: DesktopBridge;
  canReconcile: boolean;
  execution: StoredExecution;
  ready: boolean;
}) {
  const action = useAction();
  const [notice, setNotice] = useState<string>();
  return (
    <div className="authorization-review">
      {execution.status === "unknown" && !canReconcile ? (
        <p className="field-hint">当前引擎暂不支持原生历史核对，未知执行仍保持暂停，不会重发。</p>
      ) : execution.status === "unknown" ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!ready || action.busy}
          onClick={() =>
            void action.run(async () => {
              const result = await bridge.reconcileExecution(execution.id);
              setNotice(
                result.status === "unknown"
                  ? "尚未确认原生状态，不能重复回答。"
                  : "执行状态已核对，旧请求不会重新发送。",
              );
            })
          }
        >
          {action.busy ? "正在核对…" : "核对执行状态"}
        </Button>
      ) : (
        <p className="field-hint">可返回会话查看执行状态；未确认的回答不会自动重发。</p>
      )}
      {notice && (
        <p role="status" className="field-hint">
          {notice}
        </p>
      )}
      {action.error && (
        <p role="alert" className="form-error">
          {action.error}
        </p>
      )}
    </div>
  );
}
