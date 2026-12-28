import { Field } from "../components/ui/field";
import { Textarea } from "../components/ui/textarea";
import { FieldDescription } from "../components/ui/field-description";
import { FormError } from "../components/ui/status";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { DesktopBridge, RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { GroupDelivery, GroupMember, GroupSteering } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { randomId } from "../random-id";
import { deliveryControlKey, type GroupDeliveryControls } from "./group-delivery-controls";
import { type DevicesClient, knownRejection } from "./devices/client";
import { groupDeliveryCapabilities, groupSteeringReview, type ActivityControlsRequest } from "./group-activity";
import { ExecutionTraceDetails } from "./traces/execution-details";
import { primaryTraceSource, remoteTraceSource } from "./traces/sources";
import { useConversationTraces } from "./traces/view";

export function GroupDeliveryDetails({
  delivery,
  member,
  bridge,
  devices,
  snapshot,
  instanceId,
  ready,
  remoteConnected,
  steering,
  reload,
  focusRequest,
  controls,
  onFocusRequestHandled,
}: {
  delivery: GroupDelivery;
  member: GroupMember | undefined;
  bridge: DesktopBridge;
  devices: DevicesClient;
  snapshot?: RuntimeSnapshot;
  instanceId?: string;
  ready: boolean;
  remoteConnected: boolean;
  steering: readonly GroupSteering[];
  reload(): Promise<unknown>;
  focusRequest?: ActivityControlsRequest;
  controls: GroupDeliveryControls;
  onFocusRequestHandled?(id: string): void;
}) {
  const [open, setOpen] = useState(false);
  const key = deliveryControlKey(instanceId, delivery);
  const { input, unknown, notice, stopReceipt, withdrawReceipt, busy, error } = useSyncExternalStore(
    controls.subscribe,
    () => controls.get(key),
  );
  const run = (action: () => Promise<void>) => controls.run(key, action);
  const verifyOwner = async () => {
    const owner = await bridge.state();
    if (owner.status !== "ready" || !instanceId || owner.instanceId !== instanceId)
      throw Object.assign(Error("该群的原服务已变化，请重新打开。"), { statusCode: 409 });
  };
  const withdrawButton = useRef<HTMLButtonElement>(null);
  const checkWithdraw = useRef<HTMLButtonElement>(null);
  const checkExecution = useRef<HTMLButtonElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const steerField = useRef<HTMLTextAreaElement>(null);
  const executionDetails = useRef<HTMLElement>(null);
  const focusedRequest = useRef<string | undefined>(undefined);
  const field = useId();
  const conversationId = delivery.conversationId ?? member?.conversationId;
  const execution = snapshot?.executions.find(
    (entry) =>
      entry.id === delivery.executionId && entry.conversationId === conversationId && entry.agentId === member?.agentId,
  );
  const conversation = snapshot?.conversations.find(
    (entry) =>
      entry.id === conversationId &&
      entry.agentId === member?.agentId &&
      entry.purpose?.groupId === delivery.groupId &&
      entry.purpose.memberId === delivery.memberId,
  );
  const hostId = member?.remote?.hostId;
  const workerId = member?.remote?.instanceId;
  const target = useMemo(() => (hostId && workerId ? { hostId, instanceId: workerId } : undefined), [hostId, workerId]);
  const source = useMemo(() => {
    if (!open || !ready) return;
    if (!hostId) return instanceId ? primaryTraceSource(bridge, instanceId) : undefined;
    if (!target || !remoteConnected) return;
    try {
      const scope = devices.sources.capture(target);
      return remoteTraceSource(
        bridge,
        target,
        () => devices.sources.current(scope),
        (read) => devices.workspaceRead(target.hostId, read),
      );
    } catch {
      return;
    }
  }, [bridge, devices, hostId, instanceId, open, ready, remoteConnected, target]);
  useEffect(() => {
    if (open && target && remoteConnected) void devices.refreshPendingSnapshot(target, true).catch(() => undefined);
  }, [devices, open, remoteConnected, target]);
  const traces = useConversationTraces(source, conversationId ?? "", !!conversationId && open, delivery.executionId);
  const capabilities = groupDeliveryCapabilities(
    delivery,
    { owner: member, snapshot, execution: conversation ? execution : undefined, target, remoteConnected },
    ready,
    steering,
  );
  const { proven, unresolved } = groupSteeringReview(unknown, steering, capabilities.outstandingSteering);
  const stopUnresolved =
    stopReceipt && (!execution || !["completed", "failed", "cancelled"].includes(execution.status));
  const canSteer = capabilities.steer && !stopUnresolved;
  const canStop = capabilities.stop;
  useLayoutEffect(() => {
    if (!focusRequest || focusedRequest.current === focusRequest.id) return;
    const pendingWithdrawal =
      focusRequest.action === "withdraw" || (focusRequest.action === "verify" && delivery.state === "pending");
    if (!pendingWithdrawal && !open) {
      setOpen(true);
      return;
    }
    const button = pendingWithdrawal
      ? withdrawReceipt
        ? checkWithdraw.current
        : withdrawButton.current
      : focusRequest.action === "stop"
        ? stopButton.current
        : focusRequest.action === "steer"
          ? steerField.current
          : focusRequest.action === "verify" || focusRequest.action === "verifySteer"
            ? checkExecution.current
            : null;
    const target =
      button && !button.disabled ? button : (executionDetails.current ?? button?.closest<HTMLElement>("[data-author]"));
    if (!target) return;
    focusedRequest.current = focusRequest.id;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: "nearest" });
    onFocusRequestHandled?.(focusRequest.id);
  }, [delivery.state, focusRequest, onFocusRequestHandled, open, withdrawReceipt]);
  const submit = () => {
    if (!canSteer || !execution?.nativeTurnId || !input.trim() || busy || unresolved) return;
    const intent = {
      id: randomId(),
      groupId: delivery.groupId,
      deliveryId: delivery.id,
      attempt: execution.attempts,
      nativeTurnId: execution.nativeTurnId,
      input,
    };
    void run(async () => {
      const prior = controls.get(key);
      if (prior.stopReceipt || (prior.unknown && (proven?.id !== prior.unknown.id || proven.state !== "rejected")))
        return;
      await verifyOwner();
      if (prior.unknown) controls.update(key, { unknown: undefined, notice: undefined });
      let receipt: GroupSteering;
      try {
        receipt = await bridge.steerGroupDelivery(intent);
        if (
          receipt.id !== intent.id ||
          receipt.groupId !== intent.groupId ||
          receipt.deliveryId !== intent.deliveryId ||
          receipt.executionId !== execution.id ||
          receipt.conversationId !== execution.conversationId ||
          receipt.attempt !== intent.attempt ||
          receipt.nativeTurnId !== intent.nativeTurnId ||
          receipt.input !== intent.input
        )
          throw new Error("插话回执身份不符。");
      } catch (failure) {
        if (!knownRejection(failure)) controls.update(key, { unknown: intent });
        throw failure;
      }
      if (receipt.state === "accepted") {
        controls.update(key, { input: "", notice: "已插话，公开记录已保存。" });
      } else if (receipt.state === "rejected") controls.update(key, { notice: receipt.error ?? "原执行未接受插话。" });
      else controls.update(key, { unknown: intent });
      await reload();
    });
  };
  const stop = () => {
    if (!canStop || !execution || stopUnresolved) return;
    void run(async () => {
      if (controls.get(key).stopReceipt) return;
      await verifyOwner();
      controls.update(key, { notice: undefined });
      try {
        const requestId = target ? randomId() : undefined;
        const receipt =
          target && requestId
            ? await devices.mutation(
                target,
                () => bridge.cancelRemoteExecution({ ...target, executionId: execution.id, requestId }),
                { requestId, action: "cancelExecution", target: execution.id },
              )
            : await bridge.cancelExecution(execution.id);
        if (
          !receipt ||
          receipt.id !== execution.id ||
          receipt.conversationId !== execution.conversationId ||
          receipt.agentId !== execution.agentId ||
          !["completed", "failed", "cancelled"].includes(receipt.status)
        )
          throw new Error("未能核对原执行的停止回执。");
        controls.update(key, { stopReceipt: "confirmed" });
      } catch (failure) {
        if (!knownRejection(failure)) controls.update(key, { stopReceipt: "unknown" });
        throw failure;
      }
      if (target) await devices.refreshPendingSnapshot(target, true);
      await reload();
    });
  };
  return (
    <>
      {delivery.state === "pending" && !withdrawReceipt && (
        <Button
          ref={withdrawButton}
          type="button"
          variant="ghost"

          size="sm"
          disabled={!ready || busy}
          onClick={() =>
            void run(async () => {
              if (controls.get(key).withdrawReceipt) return;
              await verifyOwner();
              try {
                const receipt = await bridge.withdrawGroupDelivery({
                  groupId: delivery.groupId,
                  deliveryId: delivery.id,
                });
                if (
                  receipt.id !== delivery.id ||
                  receipt.groupId !== delivery.groupId ||
                  receipt.executionId !== delivery.executionId ||
                  receipt.state !== "cancelled"
                )
                  throw new Error("未能核对原投递的撤回回执。");
              } catch (failure) {
                if (!knownRejection(failure)) controls.update(key, { withdrawReceipt: "unknown" });
                throw failure;
              }
              controls.update(key, { withdrawReceipt: "confirmed" });
              await reload();
            })
          }
        >
          撤回未入队投递
        </Button>
      )}
      {delivery.state === "pending" && withdrawReceipt && (
        <>
          <p role="status">
            {withdrawReceipt === "confirmed"
              ? "已确认撤回，等待原投递状态同步。"
              : "撤回结果待核对，请读取原投递，勿重复操作。"}
          </p>
          <Button
            ref={checkWithdraw}
            type="button"
            variant="ghost"
            size="sm"
            disabled={!ready || busy}
            onClick={() =>
              void run(async () => {
                await reload();
              })
            }
          >
            只读核对撤回
          </Button>
        </>
      )}
      {delivery.state !== "pending" && (
        <Button
          type="button"
          size="sm"
          variant="ghost"

          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "收起本轮执行" : "查看本轮执行"}
        </Button>
      )}
      {open && (
        <section ref={executionDetails} tabIndex={-1} className="grid min-w-0 gap-2" aria-label="本轮执行详情">
          {hostId && !remoteConnected && <p>原执行设备离线，显示原实例的已知记录。</p>}
          {error && <FormError>{error}</FormError>}
          {notice && <p role="status">{notice}</p>}
          {!execution ? (
            <p>暂未读取原执行。</p>
          ) : (
            <ExecutionTraceDetails
              execution={execution}
              items={traces.state.items
                .filter(
                  ({ item }) =>
                    item.executionId === execution.id &&
                    item.conversationId === execution.conversationId &&
                    item.agentId === execution.agentId,
                )
                .map(({ item }) => item)}
              steering={
                snapshot?.steering.filter(
                  (entry) => entry.executionId === execution.id && entry.conversationId === execution.conversationId,
                ) ?? []
              }
              pending={
                snapshot?.pending.filter(
                  (entry) => entry.executionId === execution.id && entry.conversationId === execution.conversationId,
                ) ?? []
              }
              activity={traces.state.activity?.filter((entry) => entry.executionId === execution.id)}
              readContext={traces.client?.readContext}
              contextUnavailable={!source}
            />
          )}
          {traces.state.error && <p role="alert">{traces.state.error}</p>}
          {traces.state.hasMore && (
            <Button
              type="button"
              size="sm"
              disabled={traces.state.loading}
              onClick={() => void traces.client?.loadMore()}
            >
              加载更早轨迹
            </Button>
          )}
          {canStop && !stopUnresolved && (
            <Button ref={stopButton} type="button" size="sm" disabled={busy} onClick={stop}>
              {execution?.status === "queued" ? "取消本轮排队" : "停止本轮执行"}
            </Button>
          )}
          {stopUnresolved && (
            <p role="status">
              {stopReceipt === "confirmed"
                ? "已确认原执行结束，等待状态同步。"
                : "停止结果待核对，请刷新原执行，勿重复操作。"}
            </p>
          )}
          {unresolved && <p role="status">插话结果待核对，请读取原回执，不会重发。</p>}
          {proven?.state === "accepted" && <p role="status">已核对原插话，公开记录已保存。</p>}
          {proven?.state === "rejected" && <p role="status">{proven.error ?? "原执行未接受插话。"}</p>}
          {(unresolved || stopUnresolved) && (
            <Button
              ref={checkExecution}
              type="button"
              size="sm"
              disabled={busy || !ready}
              onClick={() =>
                void run(async () => {
                  if (target && remoteConnected) await devices.refreshPendingSnapshot(target, true);
                  await reload();
                })
              }
            >
              只读核对
            </Button>
          )}
          {canSteer && !unresolved && (
            <form
              className="grid min-w-0 gap-2"
              aria-label="向本轮执行插话"
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
            >
              <Field>
                <label htmlFor={field}>公开插话</label>
                <Textarea
                  ref={steerField}
                  id={field}
                  value={proven?.state === "accepted" ? "" : input}
                  maxLength={16_000}
                  onChange={(event) => {
                    controls.update(key, { notice: undefined, unknown: undefined, input: event.target.value });
                  }}
                />
                <FieldDescription>只送入本轮原生执行，确认后公开显示。</FieldDescription>
              </Field>
              <Button type="submit" size="sm" disabled={busy || !input.trim() || proven?.state === "accepted"}>
                插话到本轮
              </Button>
            </form>
          )}
        </section>
      )}
      {!open && error && <FormError>{error}</FormError>}
    </>
  );
}
