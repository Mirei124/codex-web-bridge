import { useEffect, useState, useSyncExternalStore } from "react";
import type { RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { CronPlan, CronRun } from "@cwb/runtime-core";
import { CronClient } from "./cron/client";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { Label } from "../components/ui/label";
const unfinished = (run: CronRun) => ["pending", "dispatching", "active", "unknown"].includes(run.state);
const states: Record<CronRun["state"], string> = {
  pending: "合并待执行",
  dispatching: "正在派发",
  active: "已入队 / 执行中",
  unknown: "需要核对",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
};
export function CronPage({
  client,
  snapshot,
  active,
  ready,
  onConversation,
}: {
  client: CronClient;
  snapshot?: RuntimeSnapshot;
  active: boolean;
  ready: boolean;
  onConversation: (id: string) => void;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot),
    [draft, setDraft] = useState(client.draft),
    [busy, setBusy] = useState<string>(),
    [error, setError] = useState<string>(),
    [notice, setNotice] = useState<string>();
  const [editing, setEditing] = useState<{ plan: CronPlan; name: string; expression: string; input: string }>();
  const [confirmDelete, setConfirmDelete] = useState<string>();
  useEffect(() => {
    if (active && ready) return client.start();
  }, [active, ready, client]);
  const data = state.snapshot;
  const change = (field: keyof typeof draft, value: string) => {
    const next = { ...draft, [field]: value };
    client.draft = next;
    setDraft(next);
  };
  const act = async (key: string, operation: () => Promise<unknown>, success?: string) => {
    setBusy(key);
    setError(undefined);
    setNotice(undefined);
    try {
      await operation();
      await client.refresh();
      if (success) setNotice(success);
    } catch (error) {
      setError(error instanceof Error ? error.message : "操作失败，请核对状态");
      await client.refresh();
    } finally {
      setBusy(undefined);
    }
  };
  const format = (value: string) =>
    data
      ? new Intl.DateTimeFormat("zh-CN", { timeZone: data.timezone, dateStyle: "medium", timeStyle: "short" }).format(
          new Date(value),
        )
      : "—";
  return (
    <section className="cron-page" hidden={!active} aria-labelledby="cron-title">
      <header className="feature-page-header">
        <div>
          <p className="eyebrow">自动化</p>
          <h1 id="cron-title">计划任务</h1>
          <p className="muted">复用已有会话，按执行设备本地时间运行。</p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={!ready || state.loading}
          onClick={() => void client.refresh()}
        >
          刷新计划
        </Button>
      </header>
      <p className="muted">
        设备时区：<strong>{data?.timezone ?? "正在读取"}</strong> · {data?.ready ? "调度已就绪" : "调度未就绪"}
      </p>
      {(error || state.error || data?.error) && (
        <p role="alert" className="form-error">
          {error ?? state.error ?? data?.error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <div className="cron-layout">
        <div className="cron-plans">
          {!data?.plans.length && (
            <div className="empty-state">
              <h2>还没有计划</h2>
              <p>选择已有会话，设置下一次自动发送的消息。</p>
            </div>
          )}
          {data?.plans.map((plan) => {
            const runs = data.runs.filter((run) => run.planId === plan.id),
              pending = runs.find((run) => run.state === "pending"),
              blocked = runs.some(unfinished),
              conversationId = plan.action.payload.conversationId as string;
            const conversation = snapshot?.conversations.find((item) => item.id === conversationId);
            const agent = snapshot?.agents.find((item) => item.id === conversation?.agentId);
            const latest = runs.slice(-5).reverse();
            return (
              <article key={plan.id} className="cron-plan" aria-labelledby={`cron-plan-${plan.id}`}>
                <div className="cron-plan-heading">
                  <h2 id={`cron-plan-${plan.id}`}>{plan.name}</h2>
                  <Badge variant="secondary">
                    {plan.enabled ? "已启用" : plan.pauseReason === "failed" ? "失败后暂停" : "已暂停"}
                  </Badge>
                </div>
                <p className="muted">
                  {agent?.name ?? conversation?.agentId} · {conversation?.title ?? conversationId}
                </p>
                <p>
                  <code>{plan.expression}</code> · 下次：{plan.enabled ? format(plan.nextDue) : "启用后计算"}
                </p>
                <p className="cron-message">{String(plan.action.payload.input ?? "")}</p>
                {data.planErrors?.[plan.id] && (
                  <p role="alert" className="form-error">
                    {data.planErrors[plan.id]}
                  </p>
                )}
                {runs.some((run) => run.state === "unknown") && (
                  <p className="form-error">存在结果未确认的执行，请回到会话核对。不会自动重发。</p>
                )}
                <div className="cron-actions">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!ready || !!busy}
                    onClick={() =>
                      void act(plan.id, () => client.bridge.enableCronPlan({ id: plan.id, enabled: !plan.enabled }))
                    }
                  >
                    {plan.enabled ? "暂停计划" : "启用计划"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!ready || !!busy || !plan.enabled}
                    onClick={() => void act(plan.id, () => client.run(plan.id), "本次触发已记录")}
                  >
                    {client.manualIds.has(plan.id) ? "核对本次触发" : "立即触发"}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => onConversation(conversationId)}>
                    打开会话
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={!ready || !!busy || blocked}
                    onClick={() =>
                      setEditing({
                        plan,
                        name: plan.name,
                        expression: plan.expression,
                        input: String(plan.action.payload.input),
                      })
                    }
                  >
                    编辑
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={!ready || !!busy || blocked}
                    onClick={() => setConfirmDelete(plan.id)}
                  >
                    删除
                  </Button>
                </div>
                <p className="muted">暂停仅影响后续触发；已入队的本轮继续执行。</p>
                {pending && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!ready || !!busy}
                    onClick={() =>
                      void act(
                        plan.id,
                        () => client.bridge.cancelCronPending({ id: plan.id, runId: pending.id }),
                        "已取消未入队合并项",
                      )
                    }
                  >
                    取消未入队的合并待执行项
                  </Button>
                )}
                {confirmDelete === plan.id && (
                  <div className="cron-confirm">
                    <p>删除计划并保留历史记录？</p>
                    <Button
                      type="button"
                      size="sm"
                      disabled={!!busy}
                      onClick={() =>
                        void act(plan.id, async () => {
                          await client.bridge.deleteCronPlan(plan.id);
                          setConfirmDelete(undefined);
                        })
                      }
                    >
                      确认删除
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmDelete(undefined)}>
                      保留计划
                    </Button>
                  </div>
                )}
                {!!latest.length && (
                  <ul className="cron-runs" aria-label={`${plan.name}最近运行`}>
                    {latest.map((run) => (
                      <li key={run.id}>
                        <span>
                          {states[run.state]}
                          {run.shutdownDeferred ? " · 退出后保留" : ""}
                        </span>
                        <time dateTime={run.createdAt}>{format(run.createdAt)}</time>
                        {run.error && <p>{run.error}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            );
          })}
        </div>
        <aside className="cron-editor">
          <form
            aria-labelledby="cron-form-title"
            onSubmit={(event) => {
              event.preventDefault();
              void act(
                "create",
                async () => {
                  await client.create();
                  setDraft(client.draft);
                },
                "计划已创建",
              );
            }}
          >
            <h2 id="cron-form-title">新建计划</h2>
            <div className="field">
              <Label htmlFor="cron-name">名称</Label>
              <Input
                id="cron-name"
                name="name"
                required
                maxLength={200}
                value={draft.name}
                onChange={(event) => change("name", event.target.value)}
              />
            </div>
            <div className="field">
              <Label htmlFor="cron-conversation">绑定会话</Label>
              <select
                className="cron-select"
                id="cron-conversation"
                name="conversation"
                required
                value={draft.conversationId}
                onChange={(event) => change("conversationId", event.target.value)}
              >
                <option value="">选择已有会话</option>
                {snapshot?.conversations
                  .filter((conversation) => !conversation.purpose)
                  .map((conversation) => (
                    <option key={conversation.id} value={conversation.id}>
                      {snapshot.agents.find((agent) => agent.id === conversation.agentId)?.name ?? conversation.agentId}{" "}
                      / {conversation.title ?? conversation.id}
                    </option>
                  ))}
              </select>
            </div>
            {!snapshot?.conversations.some((conversation) => !conversation.purpose) && (
              <p className="muted">请先创建 Agent 和会话，再创建计划。</p>
            )}
            <div className="field">
              <Label htmlFor="cron-expression">Cron 表达式</Label>
              <Input
                id="cron-expression"
                name="expression"
                required
                maxLength={200}
                spellCheck={false}
                value={draft.expression}
                aria-describedby="cron-expression-help"
                onChange={(event) => change("expression", event.target.value)}
              />
            </div>
            <p className="muted" id="cron-expression-help">
              5 或 6 字段。例如 0 9 * * * 为设备本地时间每天 09:00；不支持随机 H 字段。
            </p>
            <div className="field">
              <Label htmlFor="cron-message">发送消息</Label>
              <Textarea
                id="cron-message"
                name="message"
                required
                maxLength={1_000_000}
                rows={5}
                value={draft.input}
                onChange={(event) => change("input", event.target.value)}
              />
            </div>
            <Button type="submit" disabled={!ready || !!busy}>
              {busy === "create" ? "正在创建…" : client.unconfirmedCreate ? "核对创建结果" : "创建并启用"}
            </Button>
          </form>
          {editing && (
            <form
              className="cron-edit"
              aria-labelledby="cron-edit-title"
              onSubmit={(event) => {
                event.preventDefault();
                void act(
                  "edit",
                  async () => {
                    await client.bridge.editCronPlan({
                      id: editing.plan.id,
                      expectedRevision: editing.plan.revision,
                      name: editing.name,
                      expression: editing.expression,
                      input: editing.input,
                    });
                    setEditing(undefined);
                  },
                  "修改已保存",
                );
              }}
            >
              <h2 id="cron-edit-title">编辑 {editing.plan.name}</h2>
              <p className="muted">绑定会话保持不变；保存后重新计算下次时间。</p>
              <div className="field">
                <Label htmlFor="cron-edit-name">计划名称</Label>
                <Input
                  id="cron-edit-name"
                  name="edit-name"
                  required
                  maxLength={200}
                  value={editing.name}
                  onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                />
              </div>
              <div className="field">
                <Label htmlFor="cron-edit-expression">计划表达式</Label>
                <Input
                  id="cron-edit-expression"
                  name="edit-expression"
                  required
                  maxLength={200}
                  value={editing.expression}
                  onChange={(event) => setEditing({ ...editing, expression: event.target.value })}
                />
              </div>
              <div className="field">
                <Label htmlFor="cron-edit-message">计划消息</Label>
                <Textarea
                  id="cron-edit-message"
                  name="edit-message"
                  required
                  rows={4}
                  value={editing.input}
                  onChange={(event) => setEditing({ ...editing, input: event.target.value })}
                />
              </div>
              <Button type="submit" disabled={!ready || !!busy}>
                保存修改
              </Button>
              <Button type="button" variant="ghost" onClick={() => setEditing(undefined)}>
                取消编辑
              </Button>
            </form>
          )}
        </aside>
      </div>
    </section>
  );
}
