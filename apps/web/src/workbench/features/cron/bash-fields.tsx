import { useEffect, useState } from "react";
import Button from "@douyinfe/semi-ui/lib/es/button";
import type { CronClient } from "./client";
import type { CronBashAttempt, CronRun } from "@cwb/runtime-core";
import Input from "@douyinfe/semi-ui/lib/es/input";
import { Label } from "../../components/ui/label";
import Textarea from "@douyinfe/semi-ui/lib/es/input/textarea";
import type { CronDraft } from "./client";

type ActionFieldsValue = Pick<CronDraft, "action" | "input" | "bash">;

export const notificationLabels = {
  none: "无",
  failure: "仅最终失败",
  always: "每次完成",
};

const attemptLabels: Record<CronBashAttempt["state"], string> = {
  running: "运行中",
  completed: "完成",
  failed: "失败",
  timeout: "超时",
  stopped: "手动停止",
  unknown: "结果待核对",
};

export function CronActionFields({
  id,
  value,
  messageLabel,
  cwd,
  onChange,
}: {
  id: string;
  value: ActionFieldsValue;
  messageLabel: string;
  cwd?: string;
  onChange: (change: Partial<ActionFieldsValue>) => void;
}) {
  return (
    <fieldset>
      <legend>计划动作</legend>
      <div className="field">
        <Label htmlFor={id + "-action"}>动作类型</Label>
        <select
          id={id + "-action"}
          value={value.action}
          onChange={(event) => onChange({ action: event.target.value === "bash" ? "bash" : "message" })}
        >
          <option value="message">发送会话消息</option>
          <option value="bash">运行 Bash</option>
        </select>
      </div>
      {value.action === "message" ? (
        <div className="field">
          <Label htmlFor={id + "-message"}>{messageLabel}</Label>
          <Textarea
            id={id + "-message"}
            name="message"
            required
            maxLength={1_000_000}
            rows={4}
            value={value.input}
            onChange={(nextValue) => onChange({ input: nextValue })}
          />
        </div>
      ) : (
        <>
          <p className="muted">执行目录 · {cwd ?? "请先选择绑定会话"}</p>
          <div className="field">
            <Label htmlFor={id + "-command"}>Bash 命令</Label>
            <Textarea
              id={id + "-command"}
              name="command"
              required
              maxLength={32000}
              spellCheck={false}
              rows={4}
              value={value.bash.command}
              onChange={(nextValue) => onChange({ bash: { ...value.bash, command: nextValue } })}
            />
          </div>
          <div className="field">
            <Label htmlFor={id + "-timeout"}>超时（秒）</Label>
            <Input
              id={id + "-timeout"}
              name="timeoutSeconds"
              type="number"
              min={1}
              max={86400}
              required
              value={Number.isFinite(value.bash.timeoutSeconds) ? value.bash.timeoutSeconds : ""}
              onChange={(_value, event) =>
                onChange({ bash: { ...value.bash, timeoutSeconds: event.target.valueAsNumber } })
              }
            />
          </div>
          <div className="field">
            <Label htmlFor={id + "-retries"}>失败重试次数</Label>
            <Input
              id={id + "-retries"}
              name="retries"
              type="number"
              min={0}
              max={3}
              required
              value={Number.isFinite(value.bash.retries) ? value.bash.retries : ""}
              onChange={(_value, event) => onChange({ bash: { ...value.bash, retries: event.target.valueAsNumber } })}
            />
          </div>
          <div className="field">
            <Label htmlFor={id + "-failure"}>最终失败后</Label>
            <select
              id={id + "-failure"}
              value={value.bash.failure}
              onChange={(event) =>
                onChange({ bash: { ...value.bash, failure: event.target.value === "continue" ? "continue" : "pause" } })
              }
            >
              <option value="pause">暂停计划</option>
              <option value="continue">下次照常</option>
            </select>
          </div>
          <div className="field">
            <Label htmlFor={id + "-notification"}>会话通知</Label>
            <select
              id={id + "-notification"}
              value={value.bash.notify}
              onChange={(event) =>
                onChange({
                  bash: {
                    ...value.bash,
                    notify:
                      event.target.value === "always"
                        ? "always"
                        : event.target.value === "failure"
                          ? "failure"
                          : "none",
                  },
                })
              }
            >
              {Object.entries(notificationLabels).map(([id, text]) => (
                <option key={id} value={id}>
                  {text}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
    </fieldset>
  );
}

export function CronBashHistory({ run, format }: { run: CronRun; format: (date: string) => string }) {
  if (!run.bash) return null;
  return (
    <>
      <ol aria-label="Bash 尝试记录">
        {run.bash.attempts.map((attempt, index) => (
          <li key={index}>
            <p>
              {attemptLabels[attempt.state]} · 开始 {format(attempt.startedAt)}
              {attempt.endedAt && ` · 结束 ${format(attempt.endedAt)}`}
              {attempt.exitCode !== undefined && ` · 退出码 ${attempt.exitCode}`}
            </p>
            {attempt.error && <p>{attempt.error}</p>}
            {attempt.output !== undefined && <pre className="cron-message">{attempt.output || "无输出"}</pre>}
            {attempt.truncated && <p>长输出已截取。</p>}
          </li>
        ))}
      </ol>
      {run.bash.notification && (
        <p>
          会话通知 ·{" "}
          {run.bash.notification.state === "accepted"
            ? "已入队"
            : run.bash.notification.state === "skipped"
              ? "未通知"
              : "待入队"}{" "}
          · <code>{run.bash.notification.executionId}</code>
        </p>
      )}
      {run.bash.notification?.error && <p>{run.bash.notification.error}</p>}
    </>
  );
}

export function CronRunDetails({
  run,
  client,
  format,
  onConversation,
  automatic,
  focused,
}: {
  run: CronRun;
  client: CronClient;
  format: (date: string) => string;
  onConversation: (id: string) => void;
  automatic?: boolean;
  focused?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState<CronRun>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const read = (open || focused) && run.action.type === "bash";
  useEffect(() => {
    if (!read) return;
    let current = true;
    setError(undefined);
    void client.bridge.cronRunDetails({ runId: run.id }).then(
      (result) => {
        if (current) setDetails(result);
      },
      (reason: unknown) => {
        if (current) setError(reason instanceof Error ? reason.message : "无法读取运行记录");
      },
    );
    return () => {
      current = false;
    };
  }, [read, client, run.id, run.updatedAt, retry]);
  return (
    <details open={focused ? true : undefined} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{automatic ? "一次性时刻" : run.source === "manual" ? "手动触发" : "定时触发"}的运行详情</summary>
      <p>
        计划 ID <code>{run.planId}</code>
      </p>
      <p>
        运行 ID <code>{run.id}</code>
      </p>
      <p>
        执行 ID <code>{run.executionId}</code>
      </p>
      {details?.action.type === "bash" && <pre className="cron-message">{String(details.action.payload.command)}</pre>}
      <CronBashHistory run={details?.updatedAt === run.updatedAt ? details : run} format={format} />
      {read && !details && !error && <p role="status">正在读取输出…</p>}
      {error && (
        <p role="alert">
          {error}{" "}
          <Button
            htmlType="button"
            theme="borderless"
            type="tertiary"
            size="small"
            onClick={() => setRetry((value) => value + 1)}
          >
            重新读取
          </Button>
        </p>
      )}
      <Button
        htmlType="button"
        size="small"
        theme="borderless"
        type="tertiary"
        onClick={() => onConversation(String(run.action.payload.conversationId))}
      >
        打开该次运行的会话
      </Button>
    </details>
  );
}
