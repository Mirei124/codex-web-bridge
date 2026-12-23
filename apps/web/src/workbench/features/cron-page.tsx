import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "../components/ui/table";
import { Field } from "../components/ui/field";
import { FieldDescription } from "../components/ui/field-description";
import {
  Confirmation,
  ConfirmationActions,
  ConfirmationTitle,
  ConfirmationText,
  StatusPreview,
} from "../components/ui/confirmation";
import { ItemButton, ItemContent } from "../components/ui/item";
import { FormError, ListStatus, EmptyState } from "../components/ui/status";
import { NativeSelect } from "../components/ui/native-select";
import { BackButton, type BackAction } from "../components/ui/back-button";
import { DetailPane, DetailSplit, useDetailNavigation } from "../components/ui/detail-split";
import { PanelHeader } from "../components/ui/panel";
import { IconButton } from "../components/ui/icon-button";
import { RefreshCw, X } from "lucide-react";
import { AgentPauseNotice } from "./agent-pause";
import { useWorkbenchClients } from "../clients-context";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { CronPlan, CronRun } from "@cwb/runtime-core";
import { CronClient } from "./cron/client";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { Input } from "../components/ui/input";
import { CronActionFields, CronRunDetails, notificationLabels } from "./cron/bash-fields";
import { Dialog, ScrollableDialogContent, DialogDescription, DialogFooter, DialogTitle } from "../components/ui/dialog";
import { Label } from "../components/ui/label";
const operationNames = {
  create: "创建计划",
  edit: "编辑计划",
  enable: "更改启用状态",
  run: "立即触发",
  stop: "停止本次 Bash",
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
const weeklyDays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
function commonSchedule(expression: string) {
  const match = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6])$/.exec(expression);
  if (!match || Number(match[1]) > 59 || Number(match[2]) > 23) return undefined;
  return { time: `${match[2].padStart(2, "0")}:${match[1].padStart(2, "0")}`, day: match[3] };
}
function scheduleLabel(plan: CronPlan) {
  if (plan.once) return `一次性 · ${plan.once.localAt.replace("T", " ")}`;
  const parsed = commonSchedule(plan.expression);
  if (!parsed) return plan.expression;
  return parsed.day === "*" ? `每天 ${parsed.time}` : `每周 · ${weeklyDays[Number(parsed.day)]} ${parsed.time}`;
}
function scheduleExpression(time: string, day: string) {
  const [hours, minutes] = time.split(":");
  return hours && minutes ? `${Number(minutes)} ${Number(hours)} * * ${day}` : "";
}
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
  const parsed = commonSchedule(value.expression);
  const [selectedMode, setSelectedMode] = useState<string>();
  const [advanced, setAdvanced] = useState(() => (parsed ? undefined : value.expression));
  const mode =
    value.mode === "once"
      ? "once"
      : (selectedMode ?? (parsed ? (parsed.day === "*" ? "daily" : "weekly") : "advanced"));
  const time = parsed?.time ?? (value.expression ? "09:00" : "");
  const day = parsed?.day && parsed.day !== "*" ? parsed.day : "1";
  return (
    <>
      <Field>
        <Label htmlFor={id + "-mode"}>计划类型</Label>
        <NativeSelect
          id={id + "-mode"}
          value={mode}
          onChange={(event) => {
            const next = event.currentTarget.value;
            if (mode === "advanced") setAdvanced(parsed ? undefined : value.expression);
            if (next !== "once") setSelectedMode(next);
            if (next === "once") onChange({ mode: "once" });
            else if (next === "advanced") onChange({ mode: "periodic", expression: advanced ?? value.expression });
            else
              onChange({
                mode: "periodic",
                expression: scheduleExpression(time || "09:00", next === "daily" ? "*" : day),
              });
          }}
        >
          <option value="daily">每天</option>
          <option value="weekly">每周</option>
          <option value="once">一次性提醒</option>
          <option value="advanced">高级 Cron</option>
        </NativeSelect>
      </Field>
      {value.mode === "once" ? (
        <Field>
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
          <FieldDescription id={id + "-timezone"}>执行设备时区 · {timezone ?? "正在读取"}</FieldDescription>
        </Field>
      ) : mode !== "advanced" ? (
        <>
          {mode === "weekly" && (
            <Field>
              <Label htmlFor={id + "-weekday"}>星期</Label>
              <NativeSelect
                id={id + "-weekday"}
                value={day}
                onChange={(event) =>
                  onChange({ expression: scheduleExpression(time || "09:00", event.currentTarget.value) })
                }
              >
                {weeklyDays.map((label, index) => (
                  <option key={label} value={index}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field>
            <Label htmlFor={id + "-clock"}>执行时间</Label>
            <Input
              id={id + "-clock"}
              type="time"
              required
              value={time}
              aria-describedby={id + "-device-timezone"}
              onChange={(event) =>
                onChange({ expression: scheduleExpression(event.currentTarget.value, mode === "daily" ? "*" : day) })
              }
            />
            <FieldDescription id={id + "-device-timezone"}>执行设备时区 · {timezone ?? "正在读取"}</FieldDescription>
          </Field>
        </>
      ) : (
        <Field>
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
          <FieldDescription id={id + "-help"}>
            5 或 6 字段。例如 0 9 * * * 为设备本地时间每天 09:00。禁止使用随机 H 字段。
          </FieldDescription>
        </Field>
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
  deviceLabel = "主 Server",
  focusedRun,
  back,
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
  deviceLabel?: string;
  focusedRun?: string;
  back?: BackAction;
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
  const detailNavigation = useDetailNavigation();
  const searchRef = useRef<HTMLInputElement>(null);
  const newPlanRef = useRef<HTMLButtonElement>(null);
  const data = state.snapshot;
  const focused = data?.runs.find((run) => run.id === focusedRun);
  useEffect(() => {
    if (active && focused)
      detailNavigation.pane.current?.ownerDocument
        .getElementById(prefix + "-run-" + focused.id)
        ?.scrollIntoView?.({ block: "nearest" });
  }, [active, focused?.id, prefix]);
  const [runPreview, setRunPreview] = useState<{ plan: CronPlan; openedAt: string }>();
  const confirmRun = runPreview?.plan;
  const setConfirmRun = (plan?: CronPlan) =>
    setRunPreview(plan ? { plan, openedAt: new Date().toISOString() } : undefined);
  const [selectedPlanId, setSelectedPlanId] = useState<string>();
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [creating, setCreating] = useState(
    () =>
      !!(
        draft.name ||
        draft.conversationId ||
        draft.input ||
        draft.localAt ||
        draft.bash.command ||
        draft.action !== "message" ||
        draft.mode !== "periodic" ||
        draft.expression !== "0 9 * * *"
      ),
  );
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const search = query.trim().toLocaleLowerCase();
  useEffect(() => {
    if (focusedRun) {
      setDetailsOpen(true);
      setCreating(false);
      if (focused?.planId) setSelectedPlanId(focused.planId);
    }
  }, [focusedRun, focused?.planId]);
  const selectedPlan = data?.plans.find((plan) => plan.id === (selectedPlanId ?? focused?.planId)) ?? data?.plans[0];
  const byConversation = new Map(snapshot?.conversations.map((item) => [item.id, item]));
  const byAgent = new Map(snapshot?.agents.map((item) => [item.id, item]));
  const latestRuns = new Map(data?.runs.map((run) => [run.planId, run]));
  const rows = (data?.plans ?? []).filter((plan) => {
    const conversation = byConversation.get(String(plan.action.payload.conversationId));
    const agent = byAgent.get(conversation?.agentId ?? "");
    const state = plan.once?.triggeredAt && plan.enabled ? "completed" : plan.enabled ? "enabled" : "paused";
    return (
      (status === "all" || state === status) &&
      [plan.name, conversation?.title, conversation?.id, agent?.name].some((value) =>
        value?.toLocaleLowerCase().includes(search),
      )
    );
  });
  const [visibleRuns, setVisibleRuns] = useState<Record<string, number>>({});
  const planDirectory = (id: unknown) => snapshot?.conversations.find((item) => item.id === id)?.cwd;
  const confirmedConversation = snapshot?.conversations.find(
    (item) => item.id === confirmRun?.action.payload.conversationId,
  );
  const confirmedDirectory = planDirectory(confirmRun?.action.payload.conversationId);
  const currentRunPlan = data?.plans.find((plan) => plan.id === confirmRun?.id);
  const changedConfirmation =
    !!confirmRun &&
    (confirmRun.revision !== currentRunPlan?.revision ||
      JSON.stringify(confirmRun.action) !== JSON.stringify(currentRunPlan?.action));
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
    <section
      className={`@container flex min-h-0 min-w-0 flex-col hidden:hidden ${remote ? "gap-2 py-3" : "h-full overflow-auto"}`}
      hidden={!active}
      aria-labelledby={prefix + "-cron-title"}
    >
      <PanelHeader
        back={!creating && !editing ? back : undefined}
        actions={
          <>
            <IconButton
              icon={<RefreshCw />}
              label="刷新计划"
              disabled={!ready || state.loading}
              onClick={() => void client.refresh()}
            />
            <Button
              type="button"
              size="sm"
              disabled={!ready || !!editing || locked}
              ref={newPlanRef}
              onClick={(event) => {
                detailNavigation.open(event.currentTarget);
                setCreating(true);
              }}
            >
              新建计划
            </Button>
          </>
        }
      >
        <Heading id={prefix + "-cron-title"}>计划任务</Heading>
      </PanelHeader>
      <div className="grid min-w-0 gap-2 px-3 py-2">
        <FieldDescription>
          设备时区：<strong>{data?.timezone ?? (state.loading ? "正在读取" : "未读取")}</strong> ·{" "}
          {remote && !connected ? "连接已断开，远端可能继续调度，重连核对" : data?.ready ? "调度已就绪" : "调度未就绪"}
        </FieldDescription>
        {remote && connected && (
          <FieldDescription>
            计划在此设备服务端调度；关闭工作台或失去连接时，设备服务会继续运行计划。每秒最多放行一个运行。
          </FieldDescription>
        )}
        {(state.error || state.readError || data?.error) && (
          <FormError>
            {[...new Set([state.error, state.readError, data?.error].filter(Boolean))].map((message, index) => (
              <span key={message}>
                {index > 0 && <br />}
                {message}
              </span>
            ))}
          </FormError>
        )}
        {state.notice && <p role="status">{state.notice}</p>}
      </div>
      {state.pending && (
        <Confirmation role="status">
          <ConfirmationTitle asChild>
            <SectionHeading>原操作待核对</SectionHeading>
          </ConfirmationTitle>
          <ConfirmationText>
            原操作：{operationNames[state.pending.intent.kind]} · {state.pending.intent.input.id}。不会重复提交。
          </ConfirmationText>
          {state.pending.intent.kind === "create" && (
            <StatusPreview role="region" aria-label="待核对的计划内容">
              {state.pending.intent.input.name} ·{" "}
              {state.pending.intent.input.localAt ?? state.pending.intent.input.expression}
              <br />
              {state.pending.intent.input.bash?.command ?? state.pending.intent.input.input}
            </StatusPreview>
          )}
          {state.pending.intent.kind === "edit" && (
            <StatusPreview role="region" aria-label="待核对的计划内容">
              {state.pending.intent.input.name} ·{" "}
              {state.pending.intent.input.localAt ?? state.pending.intent.input.expression}
              <br />
              {state.pending.intent.input.bash?.command ?? state.pending.intent.input.input}
            </StatusPreview>
          )}
          <ConfirmationActions>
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
          </ConfirmationActions>
        </Confirmation>
      )}
      <DetailSplit embedded={remote}>
        <div className="min-w-0">
          {focused && !data?.plans.some((plan) => plan.id === focused.planId) && (
            <article id={prefix + "-run-" + focused.id} className="grid min-w-0 gap-3 p-3 wrap-anywhere">
              <SectionHeading>已删除计划的运行记录</SectionHeading>
              <CronRunDetails focused run={focused} client={client} format={format} onConversation={onConversation} />
            </article>
          )}
          {!data?.plans.length &&
            (data && !state.loading && !state.readError && !data.error ? (
              <EmptyState title={<SectionHeading>还没有计划</SectionHeading>}>
                选择已有会话，设置下一次自动发送的消息。
              </EmptyState>
            ) : (
              <ListStatus
                loading={state.loading}
                failed={!!(state.readError || data?.error)}
                loaded={!!data}
                ready={ready}
                empty="还没有计划"
              />
            ))}
          {!!data?.plans.length && (
            <>
              <div className="flex flex-wrap items-center gap-2 p-2">
                <div className="min-w-32 flex-1">
                  <Input
                    type="search"
                    ref={searchRef}
                    aria-label="搜索计划"
                    placeholder="计划、Agent 或会话"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </div>
                <div className="w-32">
                  <NativeSelect
                    aria-label="计划状态"
                    value={status}
                    onChange={(event) => setStatus(event.target.value)}
                  >
                    <option value="all">全部状态</option>
                    <option value="enabled">已启用</option>
                    <option value="paused">已暂停</option>
                    <option value="completed">已触发</option>
                  </NativeSelect>
                </div>
              </div>
              <Table aria-label="计划列表" regionLabel="计划表格可横向滚动">
                <TableHeader>
                  <TableRow>
                    <TableHead>计划名称</TableHead>
                    <TableHead>Agent</TableHead>
                    <TableHead>绑定会话</TableHead>
                    <TableHead>周期</TableHead>
                    <TableHead>下次执行</TableHead>
                    <TableHead>最近结果</TableHead>
                    <TableHead>状态</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((plan) => {
                    const conversation = byConversation.get(String(plan.action.payload.conversationId));
                    const agent = byAgent.get(conversation?.agentId ?? "");
                    const recent = latestRuns.get(plan.id);
                    const selected = !creating && detailsOpen && selectedPlan?.id === plan.id;
                    return (
                      <TableRow key={plan.id} data-state={selected ? "selected" : undefined}>
                        <TableCell className="min-w-32">
                          <ItemButton
                            size="compact"
                            data-selected={selected || undefined}
                            type="button"
                            aria-current={selected ? "true" : undefined}
                            disabled={!!editing}
                            className="max-w-48"
                            onClick={(event) => {
                              detailNavigation.open(event.currentTarget);
                              setSelectedPlanId(plan.id);
                              setDetailsOpen(true);
                              setCreating(false);
                            }}
                          >
                            <ItemContent className="whitespace-normal">{plan.name}</ItemContent>
                          </ItemButton>
                        </TableCell>
                        <TableCell className="min-w-24">
                          <span
                            className="block max-w-48 whitespace-normal wrap-anywhere"
                            title={agent?.name ?? conversation?.agentId}
                          >
                            {agent?.name ?? conversation?.agentId ?? "—"}
                          </span>
                        </TableCell>
                        <TableCell className="min-w-24">
                          <span
                            className="block max-w-48 whitespace-normal wrap-anywhere"
                            title={conversation?.title ?? conversation?.id}
                          >
                            {conversation?.title ?? conversation?.id ?? "—"}
                          </span>
                        </TableCell>
                        <TableCell className="min-w-24">
                          <span className="block max-w-48 whitespace-normal wrap-anywhere" title={scheduleLabel(plan)}>
                            {scheduleLabel(plan)}
                          </span>
                        </TableCell>
                        <TableCell>{plan.enabled && !plan.once?.triggeredAt ? format(plan.nextDue) : "—"}</TableCell>
                        <TableCell>{recent ? states[recent.state] : "—"}</TableCell>
                        <TableCell>
                          <Badge variant="secondary">
                            {plan.once?.triggeredAt && plan.enabled ? "已触发" : plan.enabled ? "已启用" : "已暂停"}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              {!rows.length && (
                <ListStatus
                  loading={state.loading}
                  failed={!!state.readError}
                  loaded={!!data}
                  ready={ready}
                  empty="没有匹配的计划。"
                />
              )}
            </>
          )}
        </div>
        <DetailPane
          ref={detailNavigation.pane}
          className="@container min-w-0"
          aria-label="计划详情或编辑"
          hidden={!(creating || editing || (detailsOpen && selectedPlan))}
        >
          <PanelHeader
            actions={
              !creating && !editing ? (
                <IconButton
                  icon={<X />}
                  label="关闭计划详情"
                  onClick={() => {
                    setDetailsOpen(false);
                    detailNavigation.close(searchRef.current ?? newPlanRef.current);
                  }}
                />
              ) : undefined
            }
          >
            {creating ? (
              <BackButton
                label="返回计划列表"
                disabled={locked || !!busy}
                onBack={() => {
                  setCreating(false);
                  setDetailsOpen(false);
                  detailNavigation.close(searchRef.current ?? newPlanRef.current);
                }}
              />
            ) : editing ? (
              <BackButton
                label="返回计划详情"
                disabled={locked || !!busy}
                onBack={() => {
                  client.endEdit();
                  setDetailsOpen(true);
                  detailNavigation.open();
                }}
              />
            ) : (
              <span>计划详情</span>
            )}
          </PanelHeader>
          {!creating &&
            !editing &&
            detailsOpen &&
            selectedPlan &&
            data &&
            [selectedPlan].map((plan) => {
              const runs = data.runs.filter((run) => run.planId === plan.id),
                pending = runs.find((run) => run.state === "pending"),
                blocked = runs.some(unfinished),
                conversationId = plan.action.payload.conversationId as string;
              const conversation = snapshot?.conversations.find((item) => item.id === conversationId);
              const agent = snapshot?.agents.find((item) => item.id === conversation?.agentId);
              const automatic = runs.find((run) => run.id === plan.once?.runId);
              const limit = visibleRuns[plan.id] ?? 5;
              const latest = runs.slice(-limit).reverse();
              if (automatic && !latest.includes(automatic)) latest.push(automatic);
              if (focused?.planId === plan.id && !latest.includes(focused)) latest.push(focused);
              return (
                <article
                  key={plan.id}
                  className="grid min-w-0 gap-3 p-3 wrap-anywhere"
                  aria-labelledby={`${prefix}-cron-plan-${plan.id}`}
                >
                  <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                    <SectionHeading className="min-w-0" id={`${prefix}-cron-plan-${plan.id}`}>
                      {plan.name}
                    </SectionHeading>
                    <Badge variant="secondary" className="shrink-0">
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
                  <FieldDescription>
                    {agent?.name ?? conversation?.agentId} · {conversation?.title ?? conversationId}
                  </FieldDescription>
                  <p>
                    {plan.once ? (
                      <>
                        一次性提醒 ·{" "}
                        {plan.once.triggeredAt
                          ? `已触发 ${format(plan.once.triggeredAt)} · 无后续自动运行`
                          : plan.enabled
                            ? `计划于 ${format(plan.nextDue)}`
                            : "已暂停，启用后核对执行时间"}
                      </>
                    ) : (
                      <>
                        <code>{plan.expression}</code> ·{" "}
                        {plan.enabled ? `下次：${format(plan.nextDue)}` : "已暂停，启用后核对执行时间"}
                      </>
                    )}
                  </p>
                  <AgentPauseNotice agent={agent} onConfigure={onConfigureAgent} />
                  {plan.action.type === "bash" ? (
                    <>
                      <FieldDescription>Bash · {conversation?.cwd ?? "绑定目录不可用"}</FieldDescription>
                      <StatusPreview role="region" aria-label="计划 Bash 命令">
                        {String(plan.action.payload.command)}
                      </StatusPreview>
                    </>
                  ) : (
                    <StatusPreview role="region" aria-label="计划消息内容">
                      {String(plan.action.payload.input ?? "")}
                    </StatusPreview>
                  )}
                  {data.planErrors?.[plan.id] && <FormError>{data.planErrors[plan.id]}</FormError>}
                  {runs.some((run) => run.state === "unknown") && (
                    <FormError>存在结果未确认的执行，请回到会话核对。不会自动重发。</FormError>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={!ready || locked || !!busy}
                      onClick={() => void act(() => client.enable(plan.id, !plan.enabled))}
                    >
                      {plan.enabled ? "暂停计划" : "启用计划"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={!ready || locked || !!busy}
                      variant="outline"
                      onClick={() => setConfirmRun(plan)}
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
                      onClick={() => {
                        client.beginEdit(plan);
                        detailNavigation.open();
                      }}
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
                  {runs
                    .filter((run) => run.action.type === "bash" && run.state === "active")
                    .map((run) => (
                      <div key={run.id}>
                        <p>运行中 · {run.bash?.attempts.at(-1) && format(run.bash.attempts.at(-1)!.startedAt)}</p>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={!ready || locked || !!busy}
                          onClick={() => void act(() => client.stop(plan.id, run.id))}
                        >
                          停止本次 Bash
                        </Button>
                      </div>
                    ))}
                  <FieldDescription>暂停仅影响后续触发；已入队的本轮继续执行。</FieldDescription>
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
                    <Confirmation>
                      <ConfirmationText>删除计划并保留历史记录？</ConfirmationText>
                      <ConfirmationActions>
                        <Button
                          type="button"
                          size="sm"
                          disabled={!ready || locked || !!busy}
                          variant="destructive"
                          onClick={() => void act(() => client.remove(plan.id))}
                        >
                          确认删除
                        </Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => client.setDelete(undefined)}>
                          保留计划
                        </Button>
                      </ConfirmationActions>
                    </Confirmation>
                  )}
                  {!!latest.length && (
                    <ul className="grid min-w-0 gap-3" aria-label={`${plan.name}最近运行`}>
                      {latest.map((run) => (
                        <li className="grid min-w-0 gap-2 wrap-anywhere" key={run.id} id={prefix + "-run-" + run.id}>
                          <span>
                            {states[run.state]}
                            {run.shutdownDeferred ? " · 退出后保留" : ""}
                          </span>
                          <time dateTime={run.createdAt}>{format(run.createdAt)}</time>
                          {run.error && <p>{run.error}</p>}
                          <CronRunDetails
                            run={run}
                            client={client}
                            format={format}
                            onConversation={onConversation}
                            focused={focusedRun === run.id}
                            automatic={run.id === plan.once?.runId}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                  {runs.length > limit && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setVisibleRuns((previous) => ({ ...previous, [plan.id]: limit + 5 }))}
                    >
                      加载更早运行
                    </Button>
                  )}
                </article>
              );
            })}
          {creating && (
            <form
              className="grid min-w-0 gap-3 p-3"
              aria-labelledby={prefix + "-cron-form-title"}
              onSubmit={(event) => {
                event.preventDefault();
                void act(() => client.create());
              }}
            >
              <SectionHeading id={prefix + "-cron-form-title"}>新建计划</SectionHeading>
              <Field>
                <Label htmlFor={prefix + "-cron-name"}>名称</Label>
                <Input
                  id={prefix + "-cron-name"}
                  name="name"
                  required
                  maxLength={200}
                  value={draft.name}
                  onChange={(event) => change("name", event.target.value)}
                />
              </Field>
              <Field>
                <Label htmlFor={prefix + "-cron-conversation"}>绑定会话</Label>
                <NativeSelect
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
                        {snapshot.agents.find((agent) => agent.id === conversation.agentId)?.name ??
                          conversation.agentId}{" "}
                        / {conversation.title ?? conversation.id}
                      </option>
                    ))}
                </NativeSelect>
              </Field>
              {!snapshot?.conversations.some((conversation) => !conversation.purpose) && (
                <FieldDescription>请先创建 Agent 和会话，再创建计划。</FieldDescription>
              )}
              <ScheduleFields
                key={draft.id}
                id={prefix + "-cron"}
                value={draft}
                timezone={data?.timezone ?? (state.loading ? "正在读取" : "未读取")}
                expressionLabel="Cron 表达式"
                onChange={(patch) => client.patchDraft(patch)}
              />
              <CronActionFields
                id={prefix + "-cron"}
                value={draft}
                messageLabel="发送消息"
                cwd={planDirectory(draft.conversationId)}
                onChange={(patch) => client.patchDraft(patch)}
              />
              <Button className="justify-self-start" type="submit" disabled={!ready || locked || !!busy}>
                {busy === "create" ? "正在创建…" : "创建并启用"}
              </Button>
            </form>
          )}
          {editing && (
            <form
              className="grid min-w-0 gap-3 p-3"
              aria-labelledby={prefix + "-cron-edit-title"}
              onSubmit={(event) => {
                event.preventDefault();
                void act(() => client.saveEdit());
              }}
            >
              <SectionHeading id={prefix + "-cron-edit-title"}>编辑 {editing.plan.name}</SectionHeading>
              <FieldDescription>可更改计划类型和时间，绑定会话保持不变。</FieldDescription>
              <Field>
                <Label htmlFor={prefix + "-cron-edit-name"}>计划名称</Label>
                <Input
                  id={prefix + "-cron-edit-name"}
                  name="edit-name"
                  required
                  maxLength={200}
                  value={editing.name}
                  onChange={(event) => client.patchEdit({ name: event.target.value })}
                />
              </Field>
              <ScheduleFields
                key={editing.plan.id}
                id={prefix + "-cron-edit"}
                value={editing}
                timezone={data?.timezone ?? (state.loading ? "正在读取" : "未读取")}
                expressionLabel="计划表达式"
                onChange={(patch) => client.patchEdit(patch)}
              />
              <CronActionFields
                id={prefix + "-cron-edit"}
                value={editing}
                messageLabel="计划消息"
                cwd={planDirectory(editing.plan.action.payload.conversationId)}
                onChange={(patch) => client.patchEdit(patch)}
              />
              <Button className="justify-self-start" type="submit" disabled={!ready || locked || !!busy}>
                保存修改
              </Button>
            </form>
          )}
        </DetailPane>
      </DetailSplit>
      <Dialog open={!!confirmRun && active} onOpenChange={(open) => !open && setConfirmRun(undefined)}>
        {confirmRun && (
          <ScrollableDialogContent closeLabel="关闭运行确认">
            <DialogTitle>{confirmRun.action.type === "bash" ? "确认运行一次 Bash" : "确认立即运行一次"}</DialogTitle>
            <div className="grid min-w-0 shrink-0 gap-2 wrap-anywhere">
              <DialogDescription>
                {confirmRun.name} · {deviceLabel}
              </DialogDescription>
              <p>
                目标会话 ·{" "}
                {confirmedConversation?.title ??
                  confirmedConversation?.id ??
                  String(confirmRun.action.payload.conversationId ?? "正在读取")}
              </p>
              <p>执行目录 · {confirmedDirectory ?? "正在读取"}</p>
              <p>
                确认后立即提交 · 核对时间 {runPreview ? format(runPreview.openedAt) : "—"} · {data?.timezone}
              </p>
              {changedConfirmation && <p role="status">计划已更改，请关闭后重新核对。</p>}
              {confirmRun.action.type === "bash" ? (
                <>
                  <p>动作 · 运行 Bash</p>
                  <StatusPreview role="region" aria-label="确认 Bash 命令">
                    {String(confirmRun.action.payload.command)}
                  </StatusPreview>
                  <p>
                    会话通知 · {notificationLabels[confirmRun.action.payload.notify as keyof typeof notificationLabels]}
                  </p>
                </>
              ) : (
                <>
                  <p>动作 · 向绑定会话发送消息</p>
                  <StatusPreview role="region" aria-label="确认消息内容">
                    {String(confirmRun.action.payload.input ?? "")}
                  </StatusPreview>
                </>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setConfirmRun(undefined)}>
                取消
              </Button>
              <Button
                type="button"
                disabled={
                  !ready ||
                  locked ||
                  !!busy ||
                  (confirmRun.action.type === "bash" && !confirmedDirectory) ||
                  changedConfirmation
                }
                onClick={() => {
                  setConfirmRun(undefined);
                  void act(() => client.run(confirmRun.id, confirmRun.revision));
                }}
              >
                确认运行
              </Button>
            </DialogFooter>
          </ScrollableDialogContent>
        )}
      </Dialog>
    </section>
  );
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedCronPage(props: Omit<import("react").ComponentProps<typeof CronPage>, "client">) {
  const { cronClient } = useWorkbenchClients();
  return <CronPage {...props} client={cronClient} />;
}
