import { AgentPauseNotice } from "./agent-pause";
import { useWorkbenchClients } from "../clients-context";
import { useEffect, useId, useSyncExternalStore } from "react";
import type { RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { CronRun } from "@cwb/runtime-core";
import { CronClient } from "./cron/client";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { Label } from "../components/ui/label";
const operationNames = {
  create: "创建计划",
  edit: "编辑计划",
  enable: "更改启用状态",
  run: "立即触发",
  cancel: "取消合并项",
  delete: "删除计划",
  restored: "历史操作",
};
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
type ScheduleFieldsValue = Pick<CronClient["draft"], "mode" | "localAt" | "expression">;

function ScheduleFields({
  id,
  value,
  timezone,
  expressionLabel,
  onChange,
}: {
  id: string;
  value: ScheduleFieldsValue;
  timezone?: string;
  expressionLabel: string;
  onChange: (change: Partial<ScheduleFieldsValue>) => void;
}) {
  return (
    <>
      <div className="field">
        <Label htmlFor={id + "-mode"}>计划类型</Label>
        <select
          id={id + "-mode"}
          value={value.mode}
          onChange={(event) => onChange({ mode: event.target.value === "once" ? "once" : "periodic" })}
        >
          <option value="periodic">周期计划</option>
          <option value="once">一次性提醒</option>
        </select>
      </div>
      {value.mode === "once" ? (
        <div className="field">
          <Label htmlFor={id + "-time"}>日期与时间</Label>
          <Input
            id={id + "-time"}
            type="datetime-local"
            step="1"
            required
            value={value.localAt}
            aria-describedby={id + "-timezone"}
            onChange={(event) => onChange({ localAt: event.target.value })}
          />
          <span className="muted" id={id + "-timezone"}>
            执行设备时区 · {timezone ?? "正在读取"}
          </span>
        </div>
      ) : (
        <div className="field">
          <Label htmlFor={id + "-expression"}>{expressionLabel}</Label>
          <Input
            id={id + "-expression"}
            required
            maxLength={200}
            spellCheck={false}
            value={value.expression}
            aria-describedby={id + "-help"}
            onChange={(event) => onChange({ expression: event.target.value })}
          />
          <span className="muted" id={id + "-help"}>
            5 或 6 字段。例如 0 9 * * * 为设备本地时间每天 09:00。禁止使用随机 H 字段。
          </span>
        </div>
      )}
    </>
  );
}

export function CronPage({
  client,
  snapshot,
  active,
  ready,
  onConversation,
  onConfigureAgent,
  remote = false,
  connected = true,
  headingLevel = 1,
}: {
  client: CronClient;
  snapshot?: RuntimeSnapshot;
  active: boolean;
  ready: boolean;
  onConversation: (id: string) => void;
  onConfigureAgent?: (id: string) => void;
  remote?: boolean;
  connected?: boolean;
  headingLevel?: 1 | 2;
}) {
  const Heading = headingLevel === 1 ? "h1" : "h2",
    SectionHeading = headingLevel === 1 ? "h2" : "h3";
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot),
    prefix = useId(),
    draft = client.draft,
    editing = client.editing,
    confirmDelete = client.confirmDelete,
    busy = state.busy,
    locked = client.locked();
  useEffect(() => {
    if (active && ready) return client.start();
  }, [active, ready, client]);
  const data = state.snapshot;
  const change = (field: keyof typeof draft, value: string) => client.patchDraft({ [field]: value });
  const act = async (operation: () => Promise<unknown>) => {
    try {
      await operation();
    } catch {
      /* Original intent and classification live in the client. */
    }
  };
  const format = (value: string) =>
    data
      ? new Intl.DateTimeFormat("zh-CN", { timeZone: data.timezone, dateStyle: "medium", timeStyle: "short" }).format(
          new Date(value),
        )
      : "—";
  return (
    <section className="cron-page" hidden={!active} aria-labelledby={prefix + "-cron-title"}>
      <header className="feature-page-header">
        <div>
          <p className="eyebrow">自动化</p>
          <Heading id={prefix + "-cron-title"}>计划任务</Heading>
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
        设备时区：<strong>{data?.timezone ?? "正在读取"}</strong> ·{" "}
        {remote && !connected ? "连接已断开，远端可能继续调度，重连核对" : data?.ready ? "调度已就绪" : "调度未就绪"}
      </p>
      {remote && connected && (
        <p className="muted">计划在此设备服务端调度；断开 SSH 不会暂停。每秒最多放行一个运行。</p>
      )}
      {(state.error || state.readError || data?.error) && (
        <p role="alert" className="form-error">
          {[...new Set([state.error, state.readError, data?.error].filter(Boolean))].map((message, index) => (
            <span key={message}>
              {index > 0 && <br />}
              {message}
            </span>
          ))}
        </p>
      )}
      {state.notice && <p role="status">{state.notice}</p>}
      {state.pending && (
        <div className="cron-confirm" role="status">
          <SectionHeading>原操作待核对</SectionHeading>
          <p>
            原操作：{operationNames[state.pending.intent.kind]} · {state.pending.intent.input.id}。不会重复提交。
          </p>
          {state.pending.intent.kind === "create" && (
            <p className="cron-message">
              {state.pending.intent.input.name} ·{" "}
              {state.pending.intent.input.localAt ?? state.pending.intent.input.expression}
              <br />
              {state.pending.intent.input.input}
            </p>
          )}
          {state.pending.intent.kind === "edit" && (
            <p className="cron-message">
              {state.pending.intent.input.name} ·{" "}
              {state.pending.intent.input.localAt ?? state.pending.intent.input.expression}
              <br />
              {state.pending.intent.input.input}
            </p>
          )}
          <Button
            type="button"
            variant="outline"
            disabled={!ready || !!busy}
            onClick={() => void client.checkUnknown()}
          >
            只读核对原操作
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={!state.pending.observed || !!busy}
            onClick={() => client.finishUnknown()}
          >
            结束核对（不撤销原提交）
          </Button>
        </div>
      )}
      <div className="cron-layout">
        <div className="cron-plans">
          {!data?.plans.length && (
            <div className="empty-state">
              <SectionHeading>还没有计划</SectionHeading>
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
            const automatic = runs.find((run) => run.id === plan.once?.runId);
            const latest = runs.slice(-5).reverse();
            if (automatic && !latest.includes(automatic)) latest.push(automatic);
            return (
              <article key={plan.id} className="cron-plan" aria-labelledby={`${prefix}-cron-plan-${plan.id}`}>
                <div className="cron-plan-heading">
                  <SectionHeading id={`${prefix}-cron-plan-${plan.id}`}>{plan.name}</SectionHeading>
                  <Badge variant="secondary">
                    {plan.once?.triggeredAt && plan.enabled
                      ? automatic
                        ? states[automatic.state]
                        : "已触发"
                      : plan.enabled
                        ? "已启用"
                        : plan.pauseReason === "failed"
                          ? "失败后暂停"
                          : "已暂停"}
                  </Badge>
                </div>
                <p className="muted">
                  {agent?.name ?? conversation?.agentId} · {conversation?.title ?? conversationId}
                </p>
                <p>
                  {plan.once ? (
                    <>
                      一次性提醒 · {format(plan.nextDue)}
                      {plan.once.triggeredAt ? " · 无后续自动运行" : ""}
                    </>
                  ) : (
                    <>
                      <code>{plan.expression}</code> · 下次：{plan.enabled ? format(plan.nextDue) : "启用后计算"}
                    </>
                  )}
                </p>
                <AgentPauseNotice agent={agent} onConfigure={onConfigureAgent} />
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
                    disabled={!ready || locked || !!busy}
                    onClick={() => void act(() => client.enable(plan.id, !plan.enabled))}
                  >
                    {plan.enabled ? "暂停计划" : "启用计划"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!ready || locked || !!busy}
                    onClick={() => void act(() => client.run(plan.id))}
                  >
                    立即触发
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => onConversation(conversationId)}>
                    打开会话
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={!ready || locked || !!busy || blocked}
                    onClick={() => client.beginEdit(plan)}
                  >
                    编辑
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={!ready || locked || !!busy || blocked}
                    onClick={() => client.setDelete(plan.id)}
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
                    disabled={!ready || locked || !!busy}
                    onClick={() => void act(() => client.cancel(plan.id, pending.id))}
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
                      disabled={!ready || locked || !!busy}
                      onClick={() => void act(() => client.remove(plan.id))}
                    >
                      确认删除
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => client.setDelete(undefined)}>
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
                        <details>
                          <summary>
                            {run.id === plan.once?.runId
                              ? "一次性时刻"
                              : run.source === "manual"
                                ? "手动触发"
                                : "定时触发"}
                            的运行详情
                          </summary>
                          <p>
                            计划 ID <code>{run.planId}</code>
                          </p>
                          <p>
                            运行 ID <code>{run.id}</code>
                          </p>
                          <p>
                            执行 ID <code>{run.executionId}</code>
                          </p>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => onConversation(run.action.payload.conversationId as string)}
                          >
                            打开该次运行的会话
                          </Button>
                        </details>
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
            aria-labelledby={prefix + "-cron-form-title"}
            onSubmit={(event) => {
              event.preventDefault();
              void act(() => client.create());
            }}
          >
            <SectionHeading id={prefix + "-cron-form-title"}>新建计划</SectionHeading>
            <div className="field">
              <Label htmlFor={prefix + "-cron-name"}>名称</Label>
              <Input
                id={prefix + "-cron-name"}
                name="name"
                required
                maxLength={200}
                value={draft.name}
                onChange={(event) => change("name", event.target.value)}
              />
            </div>
            <div className="field">
              <Label htmlFor={prefix + "-cron-conversation"}>绑定会话</Label>
              <select
                className="cron-select"
                id={prefix + "-cron-conversation"}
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
            <ScheduleFields
              id={prefix + "-cron"}
              value={draft}
              timezone={data?.timezone}
              expressionLabel="Cron 表达式"
              onChange={(patch) => client.patchDraft(patch)}
            />
            <div className="field">
              <Label htmlFor={prefix + "-cron-message"}>发送消息</Label>
              <Textarea
                id={prefix + "-cron-message"}
                name="message"
                required
                maxLength={1_000_000}
                rows={5}
                value={draft.input}
                onChange={(event) => change("input", event.target.value)}
              />
            </div>
            <Button type="submit" disabled={!ready || locked || !!busy}>
              {busy === "create" ? "正在创建…" : "创建并启用"}
            </Button>
          </form>
          {editing && (
            <form
              className="cron-edit"
              aria-labelledby={prefix + "-cron-edit-title"}
              onSubmit={(event) => {
                event.preventDefault();
                void act(() => client.saveEdit());
              }}
            >
              <SectionHeading id={prefix + "-cron-edit-title"}>编辑 {editing.plan.name}</SectionHeading>
              <p className="muted">可更改计划类型和时间，绑定会话保持不变。</p>
              <div className="field">
                <Label htmlFor={prefix + "-cron-edit-name"}>计划名称</Label>
                <Input
                  id={prefix + "-cron-edit-name"}
                  name="edit-name"
                  required
                  maxLength={200}
                  value={editing.name}
                  onChange={(event) => client.patchEdit({ name: event.target.value })}
                />
              </div>
              <ScheduleFields
                id={prefix + "-cron-edit"}
                value={editing}
                timezone={data?.timezone}
                expressionLabel="计划表达式"
                onChange={(patch) => client.patchEdit(patch)}
              />
              <div className="field">
                <Label htmlFor={prefix + "-cron-edit-message"}>计划消息</Label>
                <Textarea
                  id={prefix + "-cron-edit-message"}
                  name="edit-message"
                  required
                  rows={4}
                  value={editing.input}
                  onChange={(event) => client.patchEdit({ input: event.target.value })}
                />
              </div>
              <Button type="submit" disabled={!ready || locked || !!busy}>
                保存修改
              </Button>
              <Button type="button" variant="ghost" onClick={() => client.endEdit()}>
                取消编辑
              </Button>
            </form>
          )}
        </aside>
      </div>
    </section>
  );
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedCronPage(props: Omit<import("react").ComponentProps<typeof CronPage>, "client">) {
  const { cronClient } = useWorkbenchClients();
  return <CronPage {...props} client={cronClient} />;
}
