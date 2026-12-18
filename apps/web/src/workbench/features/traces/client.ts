import {
  isTracePage,
  runtimeServiceEventConversationId,
  type ConversationTraceQuery,
  type RuntimeEventEnvelope,
  type RuntimeTraceItem,
  type TracePage,
  type TraceContext,
  type TraceActivity,
} from "@cwb/runtime-core";
import { errorMessage } from "../../client";
export interface TraceSource {
  read(query: ConversationTraceQuery): Promise<TracePage>;
  /** One immutable device/instance source. A worker source never subscribes to primary SSE. */
  subscribe?(event: (value: RuntimeEventEnvelope) => void, refresh: () => void): () => void;
  pollMs?: number;
}
export interface TraceState {
  items: readonly { sequence: number; item: RuntimeTraceItem }[];
  activity?: readonly TraceActivity[];
  loading: boolean;
  hasMore: boolean;
  limited: boolean;
  availability: "recorded" | "unavailable";
  error?: string;
}
/** Historical pages and live catch-up have separate cursors: through is not an immutable item snapshot. */
export class TraceClient {
  private value: TraceState = {
    items: [],
    loading: false,
    hasMore: false,
    limited: false,
    availability: "unavailable",
  };
  private readonly listeners = new Set<() => void>();
  private readonly items = new Map<string, { sequence: number; item: RuntimeTraceItem }>();
  private readonly activity = new Map<number, TraceActivity>();
  private activitySupported = true;
  private scope?: Pick<ConversationTraceQuery, "conversationId" | "executionId">;
  private generation = 0;
  private historicalAfter = 0;
  private through?: number;
  private liveAfter = 0;
  private dirty = false;
  private task?: Promise<void>;
  private unsubscribe?: () => void;
  private timer?: ReturnType<typeof setInterval>;
  private eventTimer?: ReturnType<typeof setTimeout>;
  constructor(private readonly source: TraceSource) {}
  getSnapshot = () => this.value;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private set(patch: Partial<TraceState>) {
    this.value = { ...this.value, ...patch };
    for (const listener of this.listeners) listener();
  }
  open(scope: Pick<ConversationTraceQuery, "conversationId" | "executionId">) {
    this.close();
    this.scope = { ...scope };
    this.items.clear();
    this.activity.clear();
    this.activitySupported = true;
    this.historicalAfter = this.liveAfter = 0;
    this.through = undefined;
    this.set({
      items: [],
      activity: [],
      loading: false,
      hasMore: false,
      limited: false,
      availability: "unavailable",
      error: undefined,
    });
    const generation = this.generation;
    let subscribed = false;
    const signal = () => {
      this.dirty = true;
      if (subscribed && !this.task && this.eventTimer === undefined)
        this.eventTimer = setTimeout(() => {
          this.eventTimer = undefined;
          void this.refresh();
        }, 150);
    };
    const unsubscribe = this.source.subscribe?.(
      (envelope) => {
        const event = envelope.event;
        if (
          generation !== this.generation ||
          !this.scope ||
          ![
            "trace.updated",
            "trace.limited",
            "execution.stored",
            "steering.updated",
            "request.pending",
            "request.updated",
            "request.resolved",
          ].includes(event.type) ||
          runtimeServiceEventConversationId(event) !== this.scope?.conversationId ||
          (this.scope.executionId !== undefined &&
            ("executionId" in event
              ? event.executionId
              : "execution" in event
                ? event.execution.id
                : "steering" in event
                  ? event.steering.executionId
                  : "request" in event && "executionId" in event.request
                    ? event.request.executionId
                    : undefined) !== this.scope.executionId)
        )
          return;
        signal();
      },
      () => {
        if (generation === this.generation) signal();
      },
    );
    if (generation !== this.generation) {
      unsubscribe?.();
      return Promise.resolve();
    }
    this.unsubscribe = unsubscribe;
    subscribed = true;
    if (this.source.pollMs !== undefined)
      this.timer = setInterval(() => this.refresh(), Math.max(1000, this.source.pollMs));
    return this.run(true);
  }
  close() {
    this.generation++;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
    if (this.eventTimer !== undefined) clearTimeout(this.eventTimer);
    this.eventTimer = undefined;
    this.scope = undefined;
    this.task = undefined;
    this.dirty = false;
  }
  loadMore = () => (this.value.hasMore ? this.run(true) : Promise.resolve());
  refresh = () => {
    if (this.eventTimer !== undefined) clearTimeout(this.eventTimer);
    this.eventTimer = undefined;
    this.dirty = true;
    return this.scope ? this.run(this.through === undefined) : Promise.resolve();
  };
  readContext = async (executionId: string, attempt: number): Promise<TraceContext | undefined> => {
    const scope = this.scope;
    if (!scope || (scope.executionId && scope.executionId !== executionId)) return;
    const generation = this.generation;
    const page = await this.source.read({ ...scope, executionId, contextAttempt: attempt, limit: 1 });
    if (generation !== this.generation) return;
    if (
      !isTracePage(page) ||
      page.executionId !== executionId ||
      page.conversationId !== scope.conversationId ||
      page.after !== 0 ||
      (page.context && page.context.attempt !== attempt)
    )
      throw Error("引擎轨迹详情不属于所选执行尝试。");
    return page.context;
  };
  private merge(page: TracePage) {
    for (const row of page.items) {
      const item = row.item,
        key = JSON.stringify([item.executionId, item.attempt, item.nativeThreadId, item.nativeTurnId, item.itemId]),
        prior = this.items.get(key);
      if (!prior || item.revision > prior.item.revision) this.items.set(key, row);
    }
    const values = [...this.items.entries()].sort(([, a], [, b]) => a.sequence - b.sequence);
    let bytes = values.reduce((sum, [, row]) => sum + new TextEncoder().encode(JSON.stringify(row)).byteLength, 0),
      limited = page.limited || this.value.limited;
    while (values.length > 1000 || bytes > 8 * 1024 * 1024) {
      const [key, row] = values.shift()!;
      this.items.delete(key);
      bytes -= new TextEncoder().encode(JSON.stringify(row)).byteLength;
      limited = true;
    }
    for (const event of page.activity ?? []) this.activity.set(event.sequence, event);
    const activity = [...this.activity.values()].sort((a, b) => a.sequence - b.sequence);
    while (activity.length > 4096) {
      this.activity.delete(activity.shift()!.sequence);
      limited = true;
    }
    this.set({
      activity,
      items: values.map(([, row]) => row),
      limited,
      availability:
        page.availability === "recorded" || this.value.availability === "recorded" ? "recorded" : "unavailable",
    });
  }
  private async read(query: ConversationTraceQuery, generation: number) {
    let page: TracePage;
    if (this.activitySupported) {
      try {
        page = await this.source.read({ ...query, activity: 1 });
      } catch (error) {
        if (generation !== this.generation) return;
        if ((error as { statusCode?: number })?.statusCode !== 400) throw error;
        this.activitySupported = false;
        page = await this.source.read(query);
      }
    } else page = await this.source.read(query);
    if (generation !== this.generation) return;
    if (page.activity === undefined) this.activitySupported = false;
    if (
      !isTracePage(page) ||
      page.context !== undefined ||
      page.conversationId !== query.conversationId ||
      page.executionId !== query.executionId ||
      page.after !== (query.after ?? 0) ||
      (query.through !== undefined && page.snapshotSequence !== query.through)
    )
      throw Error("轨迹响应身份或游标无效，请重新读取核对。");
    this.merge(page);
    return page;
  }
  private run(history: boolean): Promise<void> {
    if (!this.scope) return Promise.resolve();
    if (this.task) return this.task;
    const generation = this.generation,
      scope = { ...this.scope };
    this.set({ loading: true, error: undefined });
    const task = (async () => {
      try {
        if (history) {
          const page = await this.read(
            {
              ...scope,
              after: this.historicalAfter,
              limit: 50,
              ...(this.through === undefined ? {} : { through: this.through }),
            },
            generation,
          );
          if (!page) return;
          if (this.through === undefined) this.liveAfter = this.through = page.snapshotSequence;
          this.historicalAfter = page.sequence;
          this.set({ hasMore: page.hasMore });
          this.dirty = true;
        }
        do {
          this.dirty = false;
          let through: number | undefined;
          while (generation === this.generation) {
            const page = await this.read(
              { ...scope, after: this.liveAfter, limit: 50, ...(through === undefined ? {} : { through }) },
              generation,
            );
            if (!page) return;
            through ??= page.snapshotSequence;
            this.liveAfter = page.sequence;
            if (!page.hasMore) break;
          }
        } while (generation === this.generation && this.dirty);
      } catch (error) {
        if (generation === this.generation) {
          this.dirty = false;
          this.set({ error: errorMessage(error, "轨迹读取失败，请重新核对。") });
        }
      } finally {
        if (generation === this.generation) this.set({ loading: false });
      }
    })();
    this.task = task;
    void task.finally(() => {
      if (generation !== this.generation || this.task !== task) return;
      this.task = undefined;
      if (this.dirty) void this.run(false);
    });
    return task;
  }
}
