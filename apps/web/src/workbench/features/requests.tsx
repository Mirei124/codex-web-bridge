import { useId, useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { StoredExecution, StoredPendingRequest } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { useAction } from "../use-workbench";
import { executionLabels } from "./conversation";

interface Question {
  id: string;
  question: string;
  isSecret?: boolean;
  isOther?: boolean;
  options?: Array<{ label: string; description?: string }>;
}
function parseQuestions(params: Record<string, unknown>): Question[] {
  if (!Array.isArray(params.questions)) return [];
  return params.questions.flatMap((value) => {
    if (!value || typeof value !== "object" || typeof value.id !== "string" || typeof value.question !== "string")
      return [];
    return [
      {
        id: value.id,
        question: value.question,
        isSecret: value.isSecret === true,
        isOther: value.isOther === true,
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
}: {
  bridge: DesktopBridge;
  request: StoredPendingRequest;
  disabled?: boolean;
}) {
  const { run, busy, error } = useAction();
  const formId = useId();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [locallySubmitted, setSubmitted] = useState(false);
  const [responseUnknown, setResponseUnknown] = useState(false);
  const submitted =
    locallySubmitted || request.state !== "pending" || request.attempt === undefined || !request.nativeTurnId;
  const params =
    request.params && typeof request.params === "object" ? (request.params as Record<string, unknown>) : {};
  const questions = parseQuestions(params);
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
  const submit = async (response: Parameters<DesktopBridge["respond"]>[0]) => {
    try {
      await bridge.respond(response);
      setSubmitted(true);
    } catch (failure) {
      const status = failure && typeof failure === "object" && "statusCode" in failure ? failure.statusCode : undefined;
      if (!(typeof status === "number" && status >= 400 && status < 500)) {
        setSubmitted(true);
        setResponseUnknown(true);
      }
      throw failure;
    }
  };
  const isApproval = ["item/commandExecution/requestApproval", "item/fileChange/requestApproval"].includes(
    request.method,
  );
  return (
    <section className="request-block">
      <h3>
        {request.state === "unknown" || responseUnknown
          ? "请求需要重新核对"
          : request.state === "responding"
            ? "正在发送回答"
            : request.state === "submitted" || locallySubmitted
              ? "等待原生确认"
              : isApproval
                ? "等待你的批准"
                : "需要你的回答"}
      </h3>
      {typeof params.reason === "string" && <p>{params.reason}</p>}
      {typeof params.command === "string" && <pre className="command-preview">{params.command}</pre>}
      {typeof params.cwd === "string" && <p className="field-hint">工作目录：{params.cwd}</p>}
      {typeof params.grantRoot === "string" && <p className="field-hint">申请写入目录：{params.grantRoot}</p>}
      {params.networkApprovalContext != null && (
        <div className="field-hint">网络访问范围：{networkScope ?? "未提供可识别的访问目标"}</div>
      )}
      {request.method === "item/fileChange/requestApproval" && params.grantRoot != null && (
        <p className="field-hint">该申请涉及会话目录授权，当前尚不支持批准。</p>
      )}
      {request.state === "unknown" || request.attempt === undefined || !request.nativeTurnId ? (
        <p className="field-hint">请求状态未确认，不能重复回答。请先核对执行状态。</p>
      ) : isApproval ? (
        <div className="approval-actions">
          {supported.includes("accept") && (
            <Button
              type="button"
              size="sm"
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
              取消调用
            </Button>
          )}
        </div>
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
                    [
                      answers[question.id] === "__custom__"
                        ? (answers[question.id + "-other"] ?? "")
                        : (answers[question.id] ?? ""),
                    ],
                  ]),
                ),
              }),
            );
          }}
        >
          {questions.map((question, index) => (
            <div className="field" key={question.id}>
              <Label htmlFor={`question-${formId}-${index}`}>{question.question}</Label>
              {question.options?.length ? (
                <select
                  id={`question-${formId}-${index}`}
                  name={question.id}
                  value={answers[question.id] ?? ""}
                  required
                  disabled={busy || submitted || disabled}
                  onChange={(event) => setAnswers({ ...answers, [question.id]: event.target.value })}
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
                  {question.isOther && <option value="__custom__">其他回答</option>}
                </select>
              ) : (
                <Input
                  id={`question-${formId}-${index}`}
                  name={question.id}
                  type={question.isSecret ? "password" : "text"}
                  value={answers[question.id] ?? ""}
                  required
                  disabled={busy || submitted || disabled}
                  autoComplete={question.isSecret ? "off" : undefined}
                  onChange={(event) => setAnswers({ ...answers, [question.id]: event.target.value })}
                />
              )}
              {question.isOther && answers[question.id] === "__custom__" && (
                <>
                  <Label htmlFor={`question-${formId}-${index}-other`}>其他回答</Label>
                  <Input
                    id={`question-${formId}-${index}-other`}
                    name={`${question.id}-other`}
                    required
                    disabled={busy || submitted || disabled}
                    type={question.isSecret ? "password" : "text"}
                    value={answers[question.id + "-other"] ?? ""}
                    onChange={(event) => setAnswers({ ...answers, [question.id + "-other"]: event.target.value })}
                  />
                </>
              )}
            </div>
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
}
export function ActivityPanel({
  bridge,
  executions,
  requests,
}: {
  bridge: DesktopBridge;
  executions: StoredExecution[];
  requests: StoredPendingRequest[];
}) {
  const { run, busy, error } = useAction();
  const [notice, setNotice] = useState<string>();
  const unfinished = executions.filter((value) =>
    ["queued", "running", "retrying", "unknown", "paused"].includes(value.status),
  );
  return (
    <aside className="activity-panel" aria-label="Agent 动态">
      <header>
        <h2>工作区动态</h2>
        <span>{requests.length ? `${requests.length} 个请求` : "暂无待处理请求"}</span>
      </header>
      <div className="activity-scroll">
        {requests.map((request) => (
          <PendingRequest
            key={`${request.executionId}-${request.attempt}-${request.nativeTurnId}-${typeof request.requestId}-${request.requestId}`}
            bridge={bridge}
            request={request}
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
                  {execution.status === "unknown" ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        void run(async () => {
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
                      disabled={busy}
                      onClick={() => {
                        void run(async () => {
                          await bridge.cancelExecution(execution.id);
                        });
                      }}
                    >
                      取消执行
                    </Button>
                  )}
                </div>
              </div>
            ))
          )}
        </section>
        {notice && (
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
