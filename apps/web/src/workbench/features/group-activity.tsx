import { useId, useState, useSyncExternalStore } from "react";
import { ChevronDown } from "lucide-react";
import type { RuntimeSnapshot } from "@cwb/desktop-contracts";
import type {
  Agent,
  GroupDelivery,
  GroupMember,
  GroupSteering,
  GroupSteeringInput,
  StoredPendingRequest,
} from "@cwb/runtime-core";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { ComposerActivityList } from "../components/ui/composer-activity";
import { FieldDescription } from "../components/ui/field-description";
import { AgentAvatar } from "./agent-profile";
import type { DevicesClient } from "./devices/client";
import { deliveryControlKey, type GroupDeliveryControls } from "./group-delivery-controls";
import { executionLabels } from "./execution-labels";

const activityLabels = {
  pending: "待分派",
  dispatching: "正在确认入队",
  active: "已入队，执行状态待确认",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
  unknown: "待核对",
} as const;

export function groupDeliverySource(
  groupId: string,
  delivery: GroupDelivery,
  member: GroupMember | undefined,
  local: RuntimeSnapshot | undefined,
  devices: ReturnType<DevicesClient["getSnapshot"]>,
) {
  const owner = member?.groupId === groupId && delivery.groupId === groupId ? member : undefined;
  const remote = owner?.remote;
  const target = remote ? { hostId: remote.hostId, instanceId: remote.instanceId } : undefined;
  const state = target ? devices.states[target.hostId] : undefined;
  const remoteConnected = !!target && state?.phase === "connected" && state.runtime?.instanceId === target.instanceId;
  const cached = target ? devices.workspaces[target.hostId] : undefined;
  const snapshot =
    owner &&
    (target
      ? cached?.target.hostId === target.hostId &&
        cached.target.instanceId === target.instanceId &&
        (state?.phase !== "connected" || remoteConnected)
        ? cached.snapshot
        : undefined
      : local);
  const conversationId = delivery.conversationId ?? owner?.conversationId;
  const conversation = snapshot?.conversations.find(
    (value) =>
      value.id === conversationId &&
      value.agentId === owner?.agentId &&
      value.purpose?.groupId === groupId &&
      value.purpose.memberId === delivery.memberId,
  );
  const execution =
    conversation &&
    snapshot?.executions.find(
      (value) =>
        value.id === delivery.executionId &&
        value.conversationId === conversation.id &&
        value.agentId === owner?.agentId,
    );
  return { owner, snapshot: conversation ? snapshot : undefined, execution, remoteConnected, target };
}

type DeliverySource = ReturnType<typeof groupDeliverySource>;
export function groupDeliveryCapabilities(
  delivery: GroupDelivery,
  source: Pick<DeliverySource, "owner" | "snapshot" | "execution" | "target" | "remoteConnected">,
  ready: boolean,
  steering: readonly GroupSteering[],
) {
  const { owner, snapshot, execution, target, remoteConnected } = source;
  const writable = ready && !!owner && !!execution && delivery.state === "active" && (!target || remoteConnected);
  const agent = snapshot?.agents.find((value) => value.id === execution?.agentId);
  const engine = snapshot?.engines.find((value) => value.id === agent?.engine);
  const outstandingSteering = steering.some(
    (entry) =>
      entry.deliveryId === delivery.id &&
      entry.attempt === execution?.attempts &&
      ["sending", "unknown"].includes(entry.state),
  );
  return {
    stop: writable && ["running", "queued", "retrying", "configuration-blocked", "paused"].includes(execution.status),
    steer:
      writable &&
      execution.status === "running" &&
      !!execution.nativeTurnId &&
      !!engine?.nativeSteering &&
      !agent?.manuallyPaused &&
      !outstandingSteering,
    outstandingSteering,
  };
}

export function groupSteeringReview(
  intent: GroupSteeringInput | undefined,
  steering: readonly GroupSteering[],
  outstanding: boolean,
) {
  const proven =
    intent &&
    steering.find(
      (entry) =>
        entry.id === intent.id &&
        entry.groupId === intent.groupId &&
        entry.deliveryId === intent.deliveryId &&
        entry.attempt === intent.attempt &&
        entry.nativeTurnId === intent.nativeTurnId &&
        entry.input === intent.input,
    );
  return {
    proven,
    unresolved: (!!intent && (!proven || proven.state === "sending" || proven.state === "unknown")) || outstanding,
  };
}

export type ActivityControl = "withdraw" | "stop" | "steer" | "inspect" | "verify" | "verifySteer";
export interface ActivityControlsRequest {
  id: string;
  action: ActivityControl;
}

export interface GroupActivityEntry {
  delivery: GroupDelivery;
  memberLabel: string;
  avatar?: Pick<Agent, "name" | "avatar">;
  sequence?: number;
  source: DeliverySource;
  ready: boolean;
  steering: readonly GroupSteering[];
  pendingRequest?: StoredPendingRequest;
}

export function activityPending({ delivery, pendingRequest }: GroupActivityEntry) {
  return !!(pendingRequest || delivery.requests?.pendingInput || delivery.requests?.pendingApproval);
}

export function shouldShowGroupActivity(entry: GroupActivityEntry) {
  const { delivery, source } = entry;
  if (["completed", "failed", "cancelled"].includes(delivery.state)) return false;
  if (
    delivery.state === "active" &&
    (!source.target || source.remoteConnected) &&
    source.execution &&
    ["completed", "failed", "cancelled"].includes(source.execution.status)
  )
    return false;
  return activityPending(entry) || ["pending", "dispatching", "active", "unknown"].includes(delivery.state);
}

export function GroupActivity({
  entries,
  instanceId,
  controls,
  onOpen,
  onControl,
  onPending,
}: {
  entries: readonly GroupActivityEntry[];
  instanceId?: string;
  controls: GroupDeliveryControls;
  onOpen(): void;
  onControl(entry: GroupActivityEntry, control: ActivityControl, trigger: HTMLElement): void;
  onPending(entry: GroupActivityEntry, trigger: HTMLElement): void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  useSyncExternalStore(controls.subscribe, controls.getVersion);
  if (!entries.length) return null;
  const members = [...new Map(entries.map((entry) => [entry.delivery.memberId, entry])).values()];
  const pending = entries.filter(activityPending).length;
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="w-full min-w-0 justify-between"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          if (!open) onOpen();
          setOpen(!open);
        }}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span aria-hidden className="flex -space-x-1.5">
            {members.slice(0, 3).map(({ delivery, avatar, memberLabel }) => (
              <AgentAvatar key={delivery.memberId} size="small" agent={avatar ?? { name: memberLabel }} />
            ))}
          </span>
          <span className="truncate">运行动态 · {members.length} 位成员</span>
        </span>
        {pending > 0 && <Badge variant="outline">{pending} 项待处理</Badge>}
        <ChevronDown aria-hidden />
      </Button>
      {open && (
        <ComposerActivityList>
          <ul id={id} aria-label="当前群执行" className="grid min-w-0 gap-2">
            {members.map(({ delivery: { memberId }, memberLabel, avatar }) => (
              <li key={memberId} className="grid min-w-0 gap-1">
                <div className="flex min-w-0 items-center gap-2">
                  <AgentAvatar agent={avatar ?? { name: memberLabel }} size="small" />
                  <span className="min-w-0 wrap-anywhere">{memberLabel}</span>
                </div>
                <ul className="grid min-w-0 gap-1">
                  {entries
                    .filter(({ delivery }) => delivery.memberId === memberId)
                    .map((entry) => {
                      const { delivery, sequence, source, ready } = entry;
                      const { target, remoteConnected } = source;
                      const execution = !target || remoteConnected ? source.execution : undefined;
                      const disabled = !ready || (!!target && !remoteConnected);
                      const receipt = controls.get(deliveryControlKey(instanceId, delivery));
                      const waiting = delivery.state === "pending" ? receipt.withdrawReceipt : receipt.stopReceipt;
                      const label = sequence === undefined ? "原消息不在当前记录" : `消息 #${sequence}`;
                      const status =
                        entry.pendingRequest?.kind === "input" || delivery.requests?.pendingInput
                          ? "待你回答"
                          : entry.pendingRequest || delivery.requests?.pendingApproval
                            ? "待审批"
                            : delivery.state === "active" && execution
                              ? executionLabels[execution.status]
                              : activityLabels[delivery.state];
                      const capabilities = groupDeliveryCapabilities(delivery, source, ready, entry.steering);
                      const steeringReview = groupSteeringReview(
                        receipt.unknown,
                        entry.steering,
                        capabilities.outstandingSteering,
                      );
                      const action: ActivityControl = waiting
                        ? "verify"
                        : delivery.state === "pending"
                          ? "withdraw"
                          : capabilities.stop
                            ? "stop"
                            : "inspect";
                      const controlLabel =
                        action === "verify"
                          ? delivery.state === "pending"
                            ? "查看撤回核对"
                            : "查看停止核对"
                          : action === "withdraw"
                            ? "查看撤回操作"
                            : action === "stop"
                              ? execution?.status === "queued"
                                ? "查看取消排队"
                                : "查看停止操作"
                              : "查看执行";
                      return (
                        <li key={delivery.id} className="flex min-w-0 flex-wrap items-center gap-1">
                          <FieldDescription>
                            {label} · {status}
                            {target && !remoteConnected ? " · 原设备未连接" : ""}
                            {waiting === "confirmed"
                              ? " · 已确认，等待同步"
                              : waiting === "unknown"
                                ? " · 原操作待核对"
                                : ""}
                          </FieldDescription>
                          {sequence !== undefined && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`${controlLabel} · ${label}`}
                              disabled={action === "withdraw" && !ready}
                              onClick={(event) => onControl(entry, action, event.currentTarget)}
                            >
                              {controlLabel}
                            </Button>
                          )}
                          {sequence !== undefined && steeringReview.unresolved && !waiting && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`查看插话核对 · ${label}`}
                              onClick={(event) => onControl(entry, "verifySteer", event.currentTarget)}
                            >
                              查看插话核对
                            </Button>
                          )}
                          {sequence !== undefined && capabilities.steer && !waiting && !steeringReview.unresolved && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`查看插话操作 · ${label}`}
                              onClick={(event) => onControl(entry, "steer", event.currentTarget)}
                            >
                              查看插话操作
                            </Button>
                          )}
                          {activityPending(entry) && !entry.pendingRequest && (
                            <FieldDescription>待办尚未同步</FieldDescription>
                          )}
                          {activityPending(entry) && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={disabled || !entry.pendingRequest || !!waiting}
                              aria-label={`去处理 · ${label}`}
                              onClick={(event) => onPending(entry, event.currentTarget)}
                            >
                              去处理
                            </Button>
                          )}
                        </li>
                      );
                    })}
                </ul>
              </li>
            ))}
          </ul>
        </ComposerActivityList>
      )}
    </>
  );
}
