import { Field } from "../components/ui/field";
import { Textarea } from "../components/ui/textarea";
import { FieldDescription } from "../components/ui/field-description";
import { FormError } from "../components/ui/status";
import { useEffect, useId, useMemo, useState } from "react";
import type { DesktopBridge, RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { GroupDelivery, GroupMember, GroupSteering, GroupSteeringInput } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { randomId } from "../random-id";
import { useAction } from "../use-workbench";
import { type DevicesClient, knownRejection } from "./devices/client";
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
}) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [unknown, setUnknown] = useState<GroupSteeringInput>();
  const [notice, setNotice] = useState<string>();
  const [uncertainStop, setUncertainStop] = useState(false);
  const { run, busy, error } = useAction();
  const field = useId();
  const conversationId = delivery.conversationId ?? member?.conversationId;
  const execution = snapshot?.executions.find(
    (entry) => entry.id === delivery.executionId && entry.conversationId === conversationId,
  );
  const conversation = snapshot?.conversations.find(
    (entry) => entry.id === conversationId && entry.purpose?.groupId === delivery.groupId,
  );
  const agent = snapshot?.agents.find((entry) => entry.id === execution?.agentId);
  const engine = snapshot?.engines.find((entry) => entry.id === agent?.engine);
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
  const writable = ready && !!execution && !!conversation && (!hostId || remoteConnected);
  const outstanding = steering.find(
    (entry) =>
      entry.deliveryId === delivery.id &&
      entry.attempt === execution?.attempts &&
      ["sending", "unknown"].includes(entry.state),
  );
  const proven = unknown && steering.find((entry) => entry.id === unknown.id);
  const unresolved = (!!unknown && !proven) || !!outstanding;
  const canSteer =
    writable &&
    delivery.state === "active" &&
    execution?.status === "running" &&
    !!execution.nativeTurnId &&
    !!engine?.nativeSteering &&
    !agent?.manuallyPaused;
  const stopUnresolved =
    uncertainStop && (!execution || !["completed", "failed", "cancelled"].includes(execution.status));
  const canStop =
    writable &&
    !!execution &&
    ["running", "queued", "retrying", "configuration-blocked", "paused"].includes(execution.status);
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
      let receipt: GroupSteering;
      try {
        receipt = await bridge.steerGroupDelivery(intent);
        if (receipt.id !== intent.id || receipt.deliveryId !== intent.deliveryId || receipt.input !== intent.input)
          throw new Error("插话回执身份不符。");
      } catch (failure) {
        if (!knownRejection(failure)) setUnknown(intent);
        throw failure;
      }
      if (receipt.state === "accepted") {
        setInput("");
        setNotice("已插话，公开记录已保存。");
      } else if (receipt.state === "rejected") setNotice(receipt.error ?? "原执行未接受插话。");
      else setUnknown(intent);
      await reload();
    });
  };
  const stop = () => {
    if (!canStop || !execution || stopUnresolved) return;
    void run(async () => {
      try {
        if (target) {
          const requestId = randomId();
          await devices.mutation(
            target,
            () => bridge.cancelRemoteExecution({ ...target, executionId: execution.id, requestId }),
            { requestId, action: "cancelExecution" },
          );
        } else await bridge.cancelExecution(execution.id);
        setNotice("已核对原执行的停止回执。");
      } catch (failure) {
        if (!knownRejection(failure)) setUncertainStop(true);
        throw failure;
      }
      if (target) await devices.refreshPendingSnapshot(target, true);
      await reload();
    });
  };
  return (
    <>
      {delivery.state === "pending" && (
        <Button
          type="button"
          variant="ghost"

          size="sm"
          disabled={!ready || busy}
          onClick={() =>
            void run(async () => {
              await bridge.withdrawGroupDelivery({ groupId: delivery.groupId, deliveryId: delivery.id });
              await reload();
            })
          }
        >
          撤回未入队投递
        </Button>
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
        <section className="grid min-w-0 gap-2" aria-label="本轮执行详情">
          {hostId && !remoteConnected && <p>原执行设备离线，显示已知记录。</p>}
          {error && <FormError>{error}</FormError>}
          {notice && <p role="status">{notice}</p>}
          {!execution ? (
            <p>暂未读取原执行。</p>
          ) : (
            <ExecutionTraceDetails
              execution={execution}
              items={traces.state.items.filter(({ item }) => item.executionId === execution.id).map(({ item }) => item)}
              steering={snapshot?.steering ?? []}
              pending={snapshot?.pending ?? []}
              activity={traces.state.activity}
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
            <Button type="button" size="sm" disabled={busy} onClick={stop}>
              停止本轮执行
            </Button>
          )}
          {stopUnresolved && <p role="status">停止结果待核对，请刷新原执行，勿重复操作。</p>}
          {unresolved && <p role="status">插话结果待核对，请读取原回执，不会重发。</p>}
          {proven?.state === "accepted" && <p role="status">已核对原插话，公开记录已保存。</p>}
          {proven?.state === "rejected" && <p role="status">{proven.error ?? "原执行未接受插话。"}</p>}
          {(unresolved || stopUnresolved) && (
            <Button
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
                  id={field}
                  value={proven?.state === "accepted" ? "" : input}
                  maxLength={16_000}
                  onChange={(event) => {
                    setNotice(undefined);
                    setUnknown(undefined);
                    setInput(event.target.value);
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
