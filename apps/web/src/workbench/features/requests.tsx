import { useId, useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { AgentPauseNotice } from "./agent-pause";
import {
  cronBashApprovalMethod,
  type Agent,
  type StoredExecution,
  type StoredPendingRequest,
  type Conversation,
} from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { useAction } from "../use-workbench";
import { requestKind } from "./request-kind";
import { executionLabels } from "./execution-labels";
import { useRequestResponse } from "./pending/response-guard";
import { usePendingFocus } from "./pending/focus";
import { requestKey, type PendingLocation } from "./pending/target";
import { ConfigurationConflictCard } from "./pending/conflict-card";

interface Question {
  id: string;
  question: string;
  isSecret?: boolean;
  isOther?: boolean;
  multiSelect?: boolean;
  options?: Array<{ label: string; description?: string }>;
}
function parseQuestions(params: Record<string, unknown>, allowOther = false): Question[] {
  if (!Array.isArray(params.questions)) return [];
  return params.questions.flatMap((value) => {
    if (!value || typeof value !== "object" || typeof value.id !== "string" || typeof value.question !== "string")
      return [];
    return [
      {
        id: value.id,
        question: value.question,
        isSecret: value.isSecret === true,
        isOther: allowOther || value.isOther === true,
        multiSelect: value.multiSelect === true,
        options: Array.isArray(value.options)
          ? value.options.filter(
              (option: unknown): option is { label: string; description?: string } =>
                !!option && typeof option === "object" && typeof (option as { label?: unknown }).label === "string",
            )
          : undefined,
      },
    ];
  });
}
export function PendingRequest({
  bridge,
  request,
  disabled = false,
  agent,
  conversation,
  source,
  responseOwner,
  focusRequest = true,
  offline = false,
}: {
  bridge: Pick<DesktopBridge, "respond">;
  request: StoredPendingRequest;
  disabled?: boolean;
  agent?: Agent;
  conversation?: Conversation;
  source?: string;
  responseOwner?: object;
  focusRequest?: boolean;
  offline?: boolean;
}) {
  const { run, busy, error } = useAction();
  const formId = useId();
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [custom, setCustom] = useState<Record<string, boolean>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const key = requestKey(request);
  const response = useRequestResponse(responseOwner, source, key);
  const location: PendingLocation | undefined = source ? { source, conversationId: request.conversationId } : undefined;
  const card = usePendingFocus(location, key, focusRequest);
  const locallySubmitted = response.state === "submitted" || response.state === "unknown";
  const responseUnknown = response.state === "unknown";
  const submitted =
    !!response.state || request.state !== "pending" || request.attempt === undefined || !request.nativeTurnId;
  const params =
    request.params && typeof request.params === "object" ? (request.params as Record<string, unknown>) : {};
  const questions = parseQuestions(params, request.engine === "claude" || request.method === "user.questions");
  const supported = Array.isArray(params.availableDecisions)
    ? params.availableDecisions.filter((value): value is string => typeof value === "string")
    : ["accept", "decline", "cancel"];
  const network =
    params.networkApprovalContext && typeof params.networkApprovalContext === "object"
      ? (params.networkApprovalContext as Record<string, unknown>)
      : undefined;
  const networkScope =
    typeof network?.host === "string"
      ? `${typeof network.protocol === "string" ? network.protocol + "://" : ""}${network.host}${typeof network.port === "number" || typeof network.port === "string" ? ":" + network.port : ""}`
      : undefined;
  const submit = (value: Parameters<DesktopBridge["respond"]>[0]) => {
    if (submitted || disabled || busy) return Promise.resolve();
    return response.submit(() => bridge.respond(value));
  };
  const isApproval = requestKind(request) === "approval";
  const cronApproval = request.method === cronBashApprovalMethod;
  const operation =
    request.method === "item/commandExecution/requestApproval"
      ? "执行命令"
      : request.method === "item/fileChange/requestApproval"
        ? "变更文件"
        : typeof params.toolName === "string"
          ? params.toolName
          : request.method === "mcpServer/elicitation/request"
            ? "MCP 调用"
            : undefined;
  const detail = (
    <section
      className="request-block"
      ref={card}
      tabIndex={-1}
      data-pending-target={key}
      data-pending-source={focusRequest !== false && !offline ? source : undefined}
      data-pending-conversation={request.conversationId}
    >
      <h3>
        {request.state === "unknown" || responseUnknown
          ? "请求需要重新核对"
          : request.state === "responding" || response.state === "sending"
            ? "正在发送回答"
            : request.state === "submitted" || locallySubmitted
              ? "等待原生确认"
              : isApproval || cronApproval
                ? "等待你的批准"
                : "需要你的回答"}
      </h3>
      {agent && <p className="field-hint">Agent · {agent.name ?? agent.id}</p>}
      {operation && <p className="field-hint">操作 · {operation}</p>}
      {typeof params.cwd !== "string" && conversation && <p className="field-hint">工作目录：{conversation.cwd}</p>}
      {offline && <p className="field-hint">执行设备离线，保留原请求待核对。</p>}
      {isApproval && !cronApproval && <p className="field-hint">允许范围 · 当前原生调用</p>}
      {typeof params.path === "string" && <p className="field-hint">操作对象 · {params.path}</p>}
      {params.changes != null && typeof params.changes === "object" && (
        <pre className="command-preview" role="region" aria-label="文件变更内容">
          {JSON.stringify(params.changes, null, 2)}
        </pre>
      )}
      {request.engine === "claude" && isApproval && params.input != null && typeof params.input === "object" && (
        <pre className="command-preview" role="region" aria-label="工具操作内容">
          {JSON.stringify(params.input, null, 2)}
        </pre>
      )}
      {request.method === "mcpServer/elicitation/request" && (
        <>
          {typeof params.message === "string" && <p>{params.message}</p>}
          {typeof params.serverName === "string" && (
            <p className="field-hint">MCP：{params.serverName} · 仅批准本次调用</p>
          )}
          {params._meta && typeof params._meta === "object" && "tool_params" in params._meta && (
            <pre className="command-preview" role="region" aria-label="MCP 工具操作内容">
              {JSON.stringify((params._meta as Record<string, unknown>).tool_params, null, 2)}
            </pre>
          )}
        </>
      )}
      {typeof params.reason === "string" && <p>{params.reason}</p>}
      {typeof params.command === "string" && <pre className="command-preview">{params.command}</pre>}
      {typeof params.cwd === "string" && <p className="field-hint">工作目录：{params.cwd}</p>}
      {cronApproval && (
        <>
          <p className="field-hint">执行设备 · {source?.startsWith('["worker",') ? "Worker" : "主 Server"}</p>
          {params.details && typeof params.details === "object" && (
            <dl>
              {Object.entries(params.details)
                .filter(([, entry]) => typeof entry === "string" || typeof entry === "number")
                .map(([label, entry]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{String(entry)}</dd>
                  </div>
                ))}
            </dl>
          )}
        </>
      )}
      {typeof params.grantRoot === "string" && <p className="field-hint">申请写入目录：{params.grantRoot}</p>}
      {params.networkApprovalContext != null && (
        <div className="field-hint">网络访问范围：{networkScope ?? "未提供可识别的访问目标"}</div>
      )}
      {request.method === "item/fileChange/requestApproval" && params.grantRoot != null && (
        <p className="field-hint">该申请涉及会话目录授权，当前尚不支持批准。</p>
      )}
      {request.state === "unknown" || request.attempt === undefined || !request.nativeTurnId ? (
        <p className="field-hint">请求状态未确认，不能重复回答。请先核对执行状态。</p>
      ) : isApproval && !cronApproval ? (
        <div className="approval-actions">
          {supported.includes("accept") && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={
                busy ||
                submitted ||
                disabled ||
                (params.networkApprovalContext != null && !networkScope) ||
                (request.method === "item/fileChange/requestApproval" && params.grantRoot != null)
              }
              onClick={() => {
                void run(() =>
                  submit({
                    attempt: request.attempt!,
                    nativeTurnId: request.nativeTurnId!,
                    executionId: request.executionId,
                    requestId: request.requestId,
                    decision: "accept",
                  }),
                );
              }}
            >
              允许本次
            </Button>
          )}

          {supported.includes("decline") && (
            <Button
              type="button"
              size="sm"
              variant="outline"

              disabled={busy || submitted || disabled}
              onClick={() => {
                void run(() =>
                  submit({
                    attempt: request.attempt!,
                    nativeTurnId: request.nativeTurnId!,
                    executionId: request.executionId,
                    requestId: request.requestId,
                    decision: "decline",
                  }),
                );
              }}
            >
              拒绝
            </Button>
          )}
          {supported.includes("cancel") && (
            <Button
              type="button"
              size="sm"
              variant="ghost"

              disabled={busy || submitted || disabled}
              onClick={() => {
                void run(() =>
                  submit({
                    attempt: request.attempt!,
                    nativeTurnId: request.nativeTurnId!,
                    executionId: request.executionId,
                    requestId: request.requestId,
                    decision: "cancel",
                  }),
                );
              }}
            >
              {request.engine === "claude" ? "取消执行" : "取消调用"}
            </Button>
          )}
        </div>
      ) : cronApproval ? (
        <form
          aria-label="Bash 计划确认"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() =>
              submit({
                attempt: request.attempt!,
                nativeTurnId: request.nativeTurnId!,
                executionId: request.executionId,
                requestId: request.requestId,
                answers: { choice: ["approve"] },
              }),
            );
          }}
        >
          <Label htmlFor={formId + "-cron-reason"}>拒绝原因（可选）</Label>
          <Input
            id={formId + "-cron-reason"}
            maxLength={2000}
            value={other.cronReason ?? ""}
            disabled={busy || submitted || disabled}
            onChange={(event) => setOther({ cronReason: event.target.value })}
          />
          <Button type="submit" size="sm" disabled={busy || submitted || disabled}>
            批准 Bash 计划
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"

            disabled={busy || submitted || disabled}
            onClick={() =>
              void run(() =>
                submit({
                  attempt: request.attempt!,
                  nativeTurnId: request.nativeTurnId!,
                  executionId: request.executionId,
                  requestId: request.requestId,
                  answers: {
                    choice: ["decline"],
                    ...(other.cronReason?.trim() ? { reason: [other.cronReason.trim()] } : {}),
                  },
                }),
              )
            }
          >
            拒绝 Bash 计划
          </Button>
        </form>
      ) : questions.length ? (
        <form
          aria-label="回答 Agent"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() =>
              submit({
                attempt: request.attempt!,
                nativeTurnId: request.nativeTurnId!,
                executionId: request.executionId,
                requestId: request.requestId,
                answers: Object.fromEntries(
                  questions.map((question) => [
                    question.id,
                    [...(answers[question.id] ?? []), ...(custom[question.id] ? [other[question.id] ?? ""] : [])],
                  ]),
                ),
              }),
            );
          }}
        >
          {questions.map((question, index) => (
            <QuestionFields
              key={question.id}
              question={question}
              id={`question-${formId}-${index}`}
              values={answers[question.id] ?? []}
              custom={!!custom[question.id]}
              other={other[question.id] ?? ""}
              disabled={busy || submitted || disabled}
              onValues={(values) => setAnswers((current) => ({ ...current, [question.id]: values }))}
              onCustom={(value) => {
                setCustom((current) => ({ ...current, [question.id]: value }));
                if (value && !question.multiSelect) setAnswers((current) => ({ ...current, [question.id]: [] }));
              }}
              onOther={(value) => setOther((current) => ({ ...current, [question.id]: value }))}
            />
          ))}
          <Button type="submit" size="sm" disabled={busy || submitted || disabled}>
            {busy ? "正在提交…" : "提交回答"}
          </Button>
        </form>
      ) : (
        <p className="field-hint">此请求暂不能在界面中回答，可取消当前执行后重试。</p>
      )}
      {(request.state === "responding" || request.state === "submitted" || locallySubmitted) && (
        <p role="status" className="field-hint">
          {responseUnknown ? "发送结果未知，请核对执行状态，不要重复发送。" : "已提交，等待 Agent 继续。"}
        </p>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </section>
  );
  if (!isApproval && !cronApproval) return detail;
  return (
    <details className="approval-disclosure">
      <summary
        data-pending-target={key}
        data-pending-source={focusRequest !== false && !offline ? source : undefined}
        data-pending-conversation={request.conversationId}
      >
        <span>待处理 · {cronApproval ? "Bash 计划" : (operation ?? "授权请求")}</span>
        <span>{agent?.name ?? agent?.id ?? "Agent"} · 查看原请求</span>
      </summary>
      {detail}
    </details>
  );
}
function QuestionFields({
  question,
  id,
  values,
  custom,
  other,
  disabled,
  onValues,
  onCustom,
  onOther,
}: {
  question: Question;
  id: string;
  values: string[];
  custom: boolean;
  other: string;
  disabled: boolean;
  onValues: (values: string[]) => void;
  onCustom: (value: boolean) => void;
  onOther: (value: string) => void;
}) {
  let token = "__custom__";
  while (question.options?.some((option) => option.label === token)) token += "_";
  return (
    <div className="field">
      {question.multiSelect && question.options?.length ? (
        <fieldset className="question-choices">
          <legend>{question.question}（可多选）</legend>
          {question.options.map((option, index) => (
            <label key={index}>
              <input
                type="checkbox"
                name={question.id}
                value={option.label}
                checked={values.includes(option.label)}
                disabled={disabled}
                required={index === 0 && values.length === 0 && !custom}
                onChange={(event) =>
                  onValues(
                    event.target.checked ? [...values, option.label] : values.filter((value) => value !== option.label),
                  )
                }
              />
              <span>
                {option.label}
                {typeof option.description === "string" && <small>{option.description}</small>}
              </span>
            </label>
          ))}
          {question.isOther && (
            <label>
              <input
                type="checkbox"
                checked={custom}
                disabled={disabled}
                onChange={(event) => onCustom(event.target.checked)}
              />
              <span>其他回答</span>
            </label>
          )}
        </fieldset>
      ) : (
        <>
          <Label htmlFor={id}>{question.question}</Label>
          {question.options?.length ? (
            <select
              id={id}
              name={question.id}
              value={custom ? token : (values[0] ?? "")}
              required
              disabled={disabled}
              onChange={(event) => {
                if (event.target.value === token) onCustom(true);
                else {
                  onCustom(false);
                  onValues([event.target.value]);
                }
              }}
            >
              <option value="" disabled>
                选择一个回答
              </option>
              {question.options.map((option) => (
                <option value={option.label} key={option.label}>
                  {option.label}
                  {typeof option.description === "string" ? `：${option.description}` : ""}
                </option>
              ))}
              {question.isOther && <option value={token}>其他回答</option>}
            </select>
          ) : (
            <Input
              id={id}
              name={question.id}
              type={question.isSecret ? "password" : "text"}
              value={values[0] ?? ""}
              required
              disabled={disabled}
              autoComplete={question.isSecret ? "off" : undefined}
              onChange={(event) => onValues([event.target.value])}
            />
          )}
        </>
      )}
      {question.isOther && custom && (
        <>
          <Label htmlFor={`${id}-other`}>其他回答</Label>
          <Input
            id={`${id}-other`}
            aria-label={`其他回答：${question.question}`}
            value={other}
            required
            disabled={disabled}
            type={question.isSecret ? "password" : "text"}
            onChange={(event) => onOther(event.target.value)}
          />
        </>
      )}
    </div>
  );
}
export function ActivityPanel({
  bridge,
  executions,
  requests,
  conversations = [],
  agents = [],
  onConfigureAgent,
  canReconcile = true,
  canReconcileFor,
  disabled = false,
  label = "Agent 动态",
  source,
  responseOwner,
  focusRequests = false,
  offline = false,
  onContinueConfiguration,
}: {
  bridge: Pick<DesktopBridge, "respond" | "cancelExecution" | "reconcileExecution">;
  canReconcile?: boolean;
  canReconcileFor?: (execution: StoredExecution) => boolean;
  label?: string;
  disabled?: boolean;
  executions: StoredExecution[];
  conversations?: readonly Conversation[];
  agents?: readonly Agent[];
  onConfigureAgent?: (agentId: string) => void;
  requests: StoredPendingRequest[];
  source?: string;
  responseOwner?: object;
  focusRequests?: boolean;
  offline?: boolean;
  onContinueConfiguration?: (id: string) => Promise<void>;
}) {
  const { run, busy, error } = useAction();
  const [notice, setNotice] = useState<string>();
  const [titleStopNoticeId, setTitleStopNoticeId] = useState<string>();
  const titleStopNoticeCurrent =
    !titleStopNoticeId ||
    (executions.some((execution) => execution.id === titleStopNoticeId) &&
      conversations.some(
        (conversation) =>
          conversation.titleGeneration?.executionId === titleStopNoticeId &&
          (conversation.titleGeneration.stopConfirmed || conversation.titleGeneration.canRetryStop),
      ));
  const unfinished = executions.filter((value) =>
    ["queued", "running", "retrying", "unknown", "paused", "configuration-blocked"].includes(value.status),
  );
  return (
    <aside className="activity-panel" aria-label={label}>
      <header>
        <h2>工作区动态</h2>
        <span>{requests.length ? `${requests.length} 个请求` : "暂无待处理请求"}</span>
      </header>
      <div className="activity-scroll">
        {requests
          .filter((request) => request.state !== "resolved")
          .map((request) => {
            const conversation = conversations.find((value) => value.id === request.conversationId);
            return (
              <PendingRequest
                key={requestKey(request)}
                bridge={bridge}
                request={request}
                disabled={disabled}
                source={source}
                responseOwner={responseOwner}
                agent={agents.find((value) => value.id === conversation?.agentId)}
                conversation={conversation}
                focusRequest={focusRequests}
                offline={offline}
              />
            );
          })}
        {focusRequests &&
          executions
            .filter((execution) => execution.status === "configuration-blocked")
            .map((execution) => (
              <ConfigurationConflictCard
                key={execution.id}
                execution={execution}
                source={source}
                active
                offline={offline}
                onContinue={disabled ? undefined : onContinueConfiguration}
              />
            ))}
        <section className="execution-panel">
          <h3>执行状态</h3>
          {unfinished.length === 0 ? (
            <p className="field-hint">当前没有等待或运行中的执行。</p>
          ) : (
            unfinished.map((execution) => (
              <div className="execution-item" key={execution.id}>
                <span className={`status-dot status-${execution.status}`} />
                <div>
                  <p>{execution.input.slice(0, 80)}</p>
                  <span className="field-hint">{executionLabels[execution.status]}</span>
                  {execution.status === "queued" && (
                    <AgentPauseNotice
                      agent={agents.find((agent) => agent.id === execution.agentId)}
                      onConfigure={onConfigureAgent}
                    />
                  )}
                  {execution.status === "unknown" &&
                  conversations.some(
                    (conversation) =>
                      conversation.id === execution.conversationId &&
                      conversation.titleGeneration?.executionId === execution.id &&
                      !conversation.titleGeneration.stopConfirmed,
                  ) ? (
                    <div>
                      <p className="field-hint">
                        主回复已返回，名称辅助调用尚缺收尾证明；主回合历史不能代替其停止证明。
                      </p>
                      {conversations.find((conversation) => conversation.id === execution.conversationId)
                        ?.titleGeneration?.canRetryStop ? (
                        <Button
                          type="button"
                          variant="outline"

                          size="sm"
                          disabled={busy || disabled}
                          onClick={() =>
                            void run(async () => {
                              setNotice(undefined);
                              setTitleStopNoticeId(execution.id);
                              const result = await bridge.cancelExecution(execution.id);
                              setNotice(
                                !["completed", "cancelled", "failed"].includes(result.status)
                                  ? "名称辅助调用仍未确认停止，保持暂停。"
                                  : "名称辅助调用已确认停止，主回复保留。",
                              );
                            })
                          }
                        >
                          重试停止名称辅助调用
                        </Button>
                      ) : (
                        <p className="field-hint">
                          当前服务无法确认原名称辅助调用已经停止。重启后缺少证明时仍保持待核对，不会重跑，也不会仅凭主回合历史解除暂停。
                        </p>
                      )}
                    </div>
                  ) : execution.status === "unknown" && !(canReconcileFor?.(execution) ?? canReconcile) ? (
                    <p className="field-hint">当前引擎暂不支持原生历史核对。未知执行保持暂停，不会自动重试。</p>
                  ) : execution.status === "unknown" ? (
                    <Button
                      type="button"
                      variant="outline"

                      size="sm"
                      disabled={busy || disabled}
                      onClick={() => {
                        void run(async () => {
                          setNotice(undefined);
                          setTitleStopNoticeId(undefined);
                          const result = await bridge.reconcileExecution(execution.id);
                          setNotice(
                            result.status === "unknown" ? "尚未确认原生执行状态，仍保持暂停。" : "执行状态已核对。",
                          );
                        });
                      }}
                    >
                      核对状态
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"

                      size="sm"
                      disabled={busy || disabled}
                      onClick={() => {
                        void run(async () => {
                          setNotice(undefined);
                          setTitleStopNoticeId(undefined);
                          await bridge.cancelExecution(execution.id);
                        });
                      }}
                    >
                      {execution.status === "queued" &&
                      agents.some((agent) => agent.id === execution.agentId && agent.manuallyPaused)
                        ? "撤回排队任务"
                        : "取消执行"}
                    </Button>
                  )}
                </div>
              </div>
            ))
          )}
        </section>
        {notice && titleStopNoticeCurrent && (
          <p role="status" className="field-hint">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
      </div>
    </aside>
  );
}
