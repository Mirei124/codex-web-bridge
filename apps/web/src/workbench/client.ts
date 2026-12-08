import type { DesktopBridge, DesktopState, RuntimeSnapshot } from "@cwb/desktop-contracts";
import { runtimeServiceEventConversationId, type RuntimeEventEnvelope } from "@cwb/runtime-core";

export function errorMessage(error: unknown, fallback: string): string {
  return error && typeof error === "object" && "message" in error && typeof error.message === "string"
    ? error.message
    : fallback;
}

export interface WorkbenchState {
  desktop: DesktopState;
  snapshot?: RuntimeSnapshot;
  error?: string;
}
const replace = <T extends { id: string }>(values: T[], value: T) =>
  values.some((item) => item.id === value.id)
    ? values.map((item) => (item.id === value.id ? value : item))
    : [...values, value];
export function applyRuntimeEvent(snapshot: RuntimeSnapshot, envelope: RuntimeEventEnvelope): RuntimeSnapshot {
  if (envelope.sequence <= snapshot.sequence) return snapshot;
  const next = { ...snapshot, sequence: envelope.sequence };
  const event = envelope.event;
  switch (event.type) {
    case "project.updated":
      next.projects = replace(snapshot.projects ?? [], event.project);
      break;
    case "steering.updated":
      next.steering = replace(snapshot.steering, event.steering);
      break;
    case "agent.created":
    case "agent.updated":
      next.agents = replace(snapshot.agents, event.agent);
      break;
    case "conversation.created":
    case "conversation.updated": {
      const reading = snapshot.conversations.find(({ id }) => id === event.conversation.id)?.reading;
      next.conversations = replace(
        snapshot.conversations,
        reading ? { ...event.conversation, reading } : event.conversation,
      );
      break;
    }
    case "execution.updated":
    case "execution.stored":
      next.executions = replace(snapshot.executions, event.execution);
      break;
    case "execution.output":
      next.executions = snapshot.executions.map((item) =>
        item.id === event.executionId ? { ...item, output: (item.output ?? "") + event.text } : item,
      );
      break;
    case "browser.takeover-request": {
      const requests = (snapshot.browserTakeoverRequests ?? []).filter(
        (request) => request.owner.leaseId !== event.request.owner.leaseId,
      );
      next.browserTakeoverRequests = event.request.state === "pending" ? [...requests, event.request] : requests;
      break;
    }
    case "request.pending":
    case "request.updated":
      next.pending = [
        ...snapshot.pending.filter(
          (item) => !(item.executionId === event.request.executionId && item.requestId === event.request.requestId),
        ),
        event.request,
      ];
      break;
    case "request.resolved":
      next.pending = snapshot.pending.filter(
        (item) => !(item.executionId === event.executionId && item.requestId === event.requestId),
      );
      break;
  }
  if (event.messageActivity || event.type === "conversation.read") {
    const id = runtimeServiceEventConversationId(event);
    next.conversations = next.conversations.map((conversation) => {
      if (conversation.id !== id || conversation.purpose) return conversation;
      const reading = conversation.reading ?? { activitySequence: 0, readSequence: 0 };
      if (event.type === "conversation.read")
        return {
          ...conversation,
          reading: { ...reading, readSequence: Math.max(reading.readSequence, event.through) },
        };
      const activity = event.messageActivity;
      return {
        ...conversation,
        reading: {
          ...reading,
          activitySequence: envelope.sequence,
          ...(activity?.kind === "reply"
            ? { reply: { sequence: envelope.sequence, executionId: activity.executionId } }
            : {}),
        },
      };
    });
  }
  return next;
}

/** Subscribe first, then fold only events newer than the snapshot cursor. */
export class WorkbenchClient {
  private state: WorkbenchState = { desktop: { status: "starting" } };
  private listeners = new Set<() => void>();
  private active = false;
  private generation = 0;
  private disposers: Array<() => void> = [];
  private buffered: RuntimeEventEnvelope[] = [];
  private refreshPending?: Promise<void>;
  private runtimeEpoch = 0;
  constructor(readonly bridge: DesktopBridge) {}
  getState = (): WorkbenchState => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  start(): () => void {
    this.active = true;
    const generation = ++this.generation;
    let stateVersion = 0;
    this.disposers = [
      this.bridge.onRuntimeEvent((event) => {
        if (
          !this.active ||
          generation !== this.generation ||
          this.state.desktop.status === "stopping" ||
          this.state.desktop.status === "stopped"
        )
          return;
        if (!this.state.snapshot || this.refreshPending) this.buffered.push(event);
        if (this.state.snapshot) this.set({ ...this.state, snapshot: applyRuntimeEvent(this.state.snapshot, event) });
      }),
      this.bridge.onState((desktop) => {
        stateVersion++;
        if (!this.active || generation !== this.generation) return;
        this.desktop(desktop);
      }),
    ];
    const before = stateVersion;
    void this.bridge
      .state()
      .then((desktop) => {
        if (!this.active || generation !== this.generation || stateVersion !== before) return;
        this.desktop(desktop);
      })
      .catch((error) => {
        if (generation === this.generation) this.report(error);
      });
    return () => {
      this.active = false;
      this.generation++;
      this.refreshPending = undefined;
      this.buffered = [];
      for (const dispose of this.disposers) dispose();
      this.disposers = [];
    };
  }
  private desktop(desktop: DesktopState) {
    const previous = this.state.desktop;
    const changed =
      (previous.instanceId !== undefined && previous.instanceId !== desktop.instanceId) ||
      ((desktop.status === "stopping" || desktop.status === "stopped") && previous.status !== desktop.status);
    if (changed) {
      this.runtimeEpoch++;
      this.refreshPending = undefined;
      this.buffered = [];
      this.set({ desktop });
    } else this.set({ ...this.state, desktop });
    if (desktop.status === "ready") void this.refresh();
  }
  refresh(): Promise<void> {
    if (this.refreshPending) return this.refreshPending;
    const generation = this.generation,
      epoch = this.runtimeEpoch;
    const pending = Promise.resolve().then(async () => {
      try {
        let snapshot = await this.bridge.snapshot();
        if (!this.active || generation !== this.generation || epoch !== this.runtimeEpoch) return;
        if (this.state.snapshot && this.state.snapshot.sequence > snapshot.sequence) snapshot = this.state.snapshot;
        for (const event of this.buffered) snapshot = applyRuntimeEvent(snapshot, event);
        this.buffered = [];
        this.set({ ...this.state, snapshot, error: undefined });
      } catch (error) {
        if (generation === this.generation && epoch === this.runtimeEpoch) this.report(error);
      } finally {
        if (this.refreshPending === pending) this.refreshPending = undefined;
      }
    });
    this.refreshPending = pending;
    return pending;
  }
  async readLatest(instanceId: string) {
    await this.refresh();
    const { desktop, snapshot, error } = this.state;
    if (desktop.instanceId !== instanceId || desktop.status !== "ready" || error) return;
    return snapshot;
  }
  private report(error: unknown) {
    if (this.active) this.set({ ...this.state, error: errorMessage(error, "无法读取工作区") });
  }
  private set(state: WorkbenchState) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
