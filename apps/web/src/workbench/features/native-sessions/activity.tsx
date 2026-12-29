import { CornerUpRight, Square } from "lucide-react";
import { nativeClaudePermission, type NativeSessionCacheTarget } from "@cwb/runtime-core";
import { useState } from "react";
import { NativeSelect } from "../../components/ui/native-select";
import { Button } from "../../components/ui/button";
import { IconButton } from "../../components/ui/icon-button";
import { ComposerActivityList } from "../../components/ui/composer-activity";
import { Checkbox } from "../../components/ui/checkbox";
import { Label } from "../../components/ui/label";
import { Confirmation, ConfirmationActions, ConfirmationText } from "../../components/ui/confirmation";
import { FormError } from "../../components/ui/status";
import type { NativeSessionsClient } from "../../native-sessions-client";
import type { useNativeThread } from "./thread";
import { NativePendingRequest } from "./pending";
import { nativeOutput } from "./protocol";

export type NativeThread = ReturnType<typeof useNativeThread>;
const pauseLabels = {
  restart: "服务已重启。核对最新历史后才能继续。",
  history: "原生历史已更新。请核对后继续。",
  unknown: "执行结果未确认。请核对原生历史。",
  occupied: "原生会话正由其他进程使用。等它结束后重新核对。",
  risk: "无法确认是否有其他进程在写入。继续可能与该进程冲突。",
  unavailable: "暂时无法核对原生记录。请重新读取。",
  configuration: "原生配置需核对。请先重新读取配置。",
  permission: "原请求的临时权限已失效。请为该条重新选择，或取消发送。",
} as const;

export function NativeRunButtons({
  thread,
  client,
  target,
  onSteer,
}: {
  thread: NativeThread;
  client: NativeSessionsClient;
  target: NativeSessionCacheTarget;
  onSteer?(): void;
}) {
  const current = thread.running;
  if (!current?.nativeTurnId) return null;
  const address = { ...target, requestId: current.requestId, nativeTurnId: current.nativeTurnId };
  const unavailable = !thread.online || thread.busy || !!thread.uncertain;
  return (
    <>
      {onSteer && target.source.engine === "codex" && !thread.activity?.pending.length && (
        <IconButton
          type="button"
          variant="outline"
          size="icon-sm"
          icon={<CornerUpRight aria-hidden />}
          label="追加到当前回合"
          tooltip
          disabled={!thread.canSend || !thread.draft.trim()}
          onClick={onSteer}
        />
      )}
      <IconButton
        type="button"
        variant="outline"
        size="icon-sm"
        icon={<Square aria-hidden />}
        label="停止当前回合"
        tooltip
        disabled={unavailable}
        onClick={() =>
          void thread.apply(
            async () => {
              await nativeOutput(client, address, "stop");
            },
            { operation: "stop", requestId: current.requestId },
          )
        }
      />
    </>
  );
}

export function NativeActivity({
  thread,
  client,
  target,
  prefix,
}: {
  thread: NativeThread;
  client: NativeSessionsClient;
  target: NativeSessionCacheTarget;
  prefix: string;
}) {
  const activity = thread.activity;
  const disabled = !thread.online || thread.busy || !!thread.uncertain;
  const pause = activity?.pause;
  return (
    <ComposerActivityList>
      <div className="grid gap-2" aria-label="原生运行动态">
        {thread.issue && <FormError>{thread.issue}</FormError>}
        {thread.uncertain && (
          <Confirmation>
            <ConfirmationText>操作结果未确认。请只读核对原请求。</ConfirmationText>
            <ConfirmationActions>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!thread.online || thread.busy}
                onClick={thread.checkReceipt}
              >
                只读核对原请求
              </Button>
            </ConfirmationActions>
          </Confirmation>
        )}
        {pause && (
          <Confirmation>
            <ConfirmationText>{pauseLabels[pause]}</ConfirmationText>
            {thread.review && <ConfirmationText>已读取最新历史。请查看上方会话记录后确认。</ConfirmationText>}
            {thread.review?.history.cache?.hasOtherBranches && (
              <ConfirmationText>
                Claude 记录中有其他对话分支。继续时，Claude 选择的分支可能与这里显示的不同。
              </ConfirmationText>
            )}
            {(pause === "risk" ||
              (target.source.engine === "claude" && (pause !== "configuration" || thread.sourceReady))) &&
              thread.review &&
              thread.head && (
                <div className="flex items-start gap-2">
                  <Checkbox
                    id={prefix + "-risk"}
                    checked={thread.risk}
                    disabled={disabled}
                    onCheckedChange={(value) => thread.setRisk(value === true)}
                  />
                  <Label htmlFor={prefix + "-risk"}>了解可能有其他进程写入，仍继续本次队列</Label>
                </div>
              )}
            {pause === "permission" && thread.review && thread.head?.state === "queued" && (
              <RenewPermission key={thread.head.requestId} prefix={prefix} disabled={disabled} thread={thread} />
            )}
            <ConfirmationActions>
              {pause === "configuration" && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => thread.refreshSource()}
                >
                  重新读取原生配置
                </Button>
              )}
              <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={thread.inspectHistory}>
                读取最新原生历史
              </Button>
              {thread.review && thread.head && pause !== "configuration" && pause !== "permission" && (
                <Button
                  type="button"
                  size="sm"
                  disabled={disabled || (pause === "risk" && !thread.risk)}
                  onClick={() => thread.continueQueue()}
                >
                  确认历史并继续队列
                </Button>
              )}
              {thread.review && thread.head && pause === "configuration" && thread.sourceReady && (
                <Button type="button" size="sm" disabled={disabled} onClick={() => thread.continueQueue()}>
                  确认历史并继续队列
                </Button>
              )}
            </ConfirmationActions>
          </Confirmation>
        )}
        {thread.confirmation && (
          <Confirmation>
            <ConfirmationText>原生接口或 Provider 有变动。确认后保存新的来源，原生历史仍需单独核对。</ConfirmationText>
            <ConfirmationActions>
              <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={thread.cancelSource}>
                取消来源变更
              </Button>
              <Button type="button" size="sm" disabled={disabled} onClick={() => thread.refreshSource(true)}>
                确认新的原生来源
              </Button>
            </ConfirmationActions>
          </Confirmation>
        )}
        {activity?.queue.map((entry) => (
          <div key={entry.requestId} className="flex min-w-0 flex-wrap items-center gap-2">
            <span>
              {entry.state === "active" ? "正在执行" : entry.state === "queued" ? "等待发送" : "回合结果待核对"}
            </span>
            {entry.input && (
              <span className="min-w-0 flex-1 truncate" title={entry.input}>
                {entry.input}
              </span>
            )}
            {entry.message && <span>{entry.message}</span>}
            {entry.state === "queued" && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() =>
                  void thread.apply(
                    async () => {
                      await nativeOutput(client, { ...target, requestId: entry.requestId }, "cancel");
                    },
                    { operation: "cancel", requestId: entry.requestId },
                  )
                }
              >
                取消排队消息
              </Button>
            )}
          </div>
        ))}
        {activity?.pending.map((request) => (
          <NativePendingRequest
            key={JSON.stringify([request.executionRequestId, request.nativeTurnId, request.requestId])}
            request={request}
            busy={disabled}
            onApprove={(decision) =>
              void thread.apply(
                async () => {
                  await nativeOutput(
                    client,
                    {
                      ...target,
                      requestId: request.executionRequestId,
                      nativeTurnId: request.nativeTurnId,
                      pendingRequestId: request.requestId,
                      decision,
                    },
                    "approval",
                  );
                },
                { operation: "approval", requestId: request.executionRequestId, pendingRequestId: request.requestId },
              )
            }
            onAnswer={(answers) =>
              void thread.apply(
                async () => {
                  await nativeOutput(
                    client,
                    {
                      ...target,
                      requestId: request.executionRequestId,
                      nativeTurnId: request.nativeTurnId,
                      pendingRequestId: request.requestId,
                      answers,
                    },
                    "answer",
                  );
                },
                { operation: "answer", requestId: request.executionRequestId, pendingRequestId: request.requestId },
              )
            }
          />
        ))}
      </div>
    </ComposerActivityList>
  );
}

function RenewPermission({ prefix, disabled, thread }: { prefix: string; disabled: boolean; thread: NativeThread }) {
  const [mode, setMode] = useState<ReturnType<typeof nativeClaudePermission>>();
  const [confirmed, setConfirmed] = useState(false);
  return (
    <div className="grid gap-2">
      <Label htmlFor={prefix + "-queued-mode"}>该条消息的临时权限</Label>
      <NativeSelect
        id={prefix + "-queued-mode"}
        value={mode ?? ""}
        disabled={disabled}
        onChange={(event) => {
          setMode(nativeClaudePermission(event.target.value));
          setConfirmed(false);
        }}
      >
        <option value="">选择权限</option>
        <option value="default">默认权限</option>
        <option value="plan">规划</option>
        <option value="acceptEdits">接受编辑</option>
        <option value="dontAsk">不询问</option>
        <option value="bypassPermissions">跳过权限检查</option>
      </NativeSelect>
      {mode === "bypassPermissions" && (
        <div className="flex items-start gap-2">
          <Checkbox
            id={prefix + "-queued-bypass"}
            checked={confirmed}
            disabled={disabled}
            onCheckedChange={(value) => setConfirmed(value === true)}
          />
          <Label htmlFor={prefix + "-queued-bypass"}>确认仅为该条消息跳过权限检查</Label>
        </div>
      )}
      <ConfirmationActions>
        <Button
          type="button"
          size="sm"
          disabled={disabled || !mode || (mode === "bypassPermissions" && !confirmed)}
          onClick={() =>
            thread.continueQueue({
              permissionMode: mode,
              ...(mode === "bypassPermissions" && confirmed ? { confirmDangerous: true } : {}),
            })
          }
        >
          确认历史并继续队列
        </Button>
      </ConfirmationActions>
    </div>
  );
}
