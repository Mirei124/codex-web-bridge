import { FormError } from "../../components/ui/status";
import { ConfirmationActions } from "../../components/ui/confirmation";
import { Dialog, ScrollableDialogContent, DialogTitle } from "../../components/ui/dialog";
import type { RemoteStopPreview, RemoteStopReview } from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";

export type DeviceDecision =
  | { kind: "stop"; hostId: string; preview: RemoteStopPreview }
  | { kind: "review"; hostId: string; instanceId: string; operationId: string; result?: RemoteStopReview }
  | { kind: "remove"; hostId: string; name: string };

export function DeviceLifecycleDialog({
  decision,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  decision: DeviceDecision;
  busy: boolean;
  error?: string;
  onClose(): void;
  onConfirm(): void;
}) {
  const title =
    decision.kind === "stop" ? "停止 Worker 前核对" : decision.kind === "review" ? "核对原停止请求" : "解除设备登记";
  const button = decision.kind === "stop" ? "确认停止" : decision.kind === "review" ? "只读核对" : "确认解除登记";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <ScrollableDialogContent
        hideClose={busy}
        closeLabel="关闭设备操作确认"
        aria-describedby={undefined}
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <DialogTitle>{title}</DialogTitle>
        <div className="grid min-w-0 shrink-0 gap-2 wrap-anywhere">
          {error && <FormError>{error}</FormError>}
          {decision.kind === "stop" && (
            <>
              <p>目标 Worker 实例 {decision.preview.instanceId}</p>
              {decision.preview.observedAt && <p>读取时间 {new Date(decision.preview.observedAt).toLocaleString()}</p>}
              <dl>
                <dt>执行与队列</dt>
                <dd>
                  {decision.preview.execution
                    ? `运行中 ${decision.preview.execution.running}，排队 ${decision.preview.execution.queued}（Agent 暂停 ${decision.preview.execution.pausedQueued}），配置待处理 ${decision.preview.execution.blocked}，审批或提问 ${decision.preview.execution.requests}，结果待核对 ${decision.preview.execution.unknown}`
                    : "当前无法核实"}
                </dd>
                <dt>计划及运行</dt>
                <dd>
                  {decision.preview.plans
                    ? `启用 ${decision.preview.plans.enabled}，暂停 ${decision.preview.plans.paused}，待运行或运行中 ${decision.preview.plans.activeRuns}，结果待核对 ${decision.preview.plans.unknownRuns}`
                    : "当前无法核实"}
                </dd>
              </dl>
              <p>停止会影响此 Worker 正在执行或等待的工作。这里显示上次读取时的状态。</p>
            </>
          )}
          {decision.kind === "review" && (
            <>
              <p>
                请求 {decision.operationId} · 实例 {decision.instanceId}
              </p>
              <p role="status">
                {decision.result?.observation === "stopped"
                  ? "已核对原实例停止。"
                  : decision.result?.observation === "running"
                    ? "原实例仍在运行。原停止请求未确认。"
                    : decision.result?.observation === "different-instance"
                      ? "当前是另一个实例，原停止结果尚未确认。"
                      : "原停止结果尚未确认。"}
              </p>
              <p>只读核对只读取原回执与 SSH 当前状态。</p>
            </>
          )}
          {decision.kind === "remove" && (
            <p>解除 {decision.name} 的登记。远端程序、数据、执行和计划继续由该设备管理。此处保留已知历史供只读查看。</p>
          )}
        </div>
        <ConfirmationActions>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            关闭
          </Button>
          <Button
            type="button"
            variant={decision.kind === "review" ? "default" : "destructive"}
            disabled={busy}
            onClick={onConfirm}
          >
            {button}
          </Button>
        </ConfirmationActions>
      </ScrollableDialogContent>
    </Dialog>
  );
}
