import { expect, it, vi } from "vitest";
import type { RuntimeEventEnvelope, TracePage } from "@cwb/runtime-core";
import { TraceClient, type TraceSource } from "./client";
import { primaryTraceSource, remoteTraceSource } from "./sources";
import { makeBridge } from "../../test-bridge";
function row(sequence: number, itemId = "i", revision = 1, conversationId = "c") {
  return {
    sequence,
    item: {
      conversationId,
      agentId: "a",
      executionId: "e",
      attempt: 1,
      nativeThreadId: "n",
      nativeTurnId: "t",
      itemId,
      revision,
      kind: "reasoning" as const,
      state: "running" as const,
      text: `revision-${revision}`,
      firstObservedAt: "2026-11-17T00:00:00.000Z",
      observedAt: "2026-11-17T00:00:00.000Z",
      truncatedFields: [],
    },
  };
}
function page(
  items: ReturnType<typeof row>[],
  after = 0,
  snapshotSequence = 10,
  hasMore = false,
  conversationId = "c",
): TracePage {
  return {
    conversationId,
    items,
    after,
    snapshotSequence,
    sequence: hasMore ? items.at(-1)!.sequence : snapshotSequence,
    hasMore,
    limited: false,
    availability: "recorded",
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}
const event = (sequence: number, itemId = "i"): RuntimeEventEnvelope => ({
  sequence,
  event: { type: "trace.updated", conversationId: "c", executionId: "e", attempt: 1, itemId, revision: 2 },
});
it("subscribes first and catches an unread item moved beyond historical through without dropping its newer revision", async () => {
  let listener!: (event: RuntimeEventEnvelope) => void;
  const historical = deferred<TracePage>();
  const read = vi
    .fn<TraceSource["read"]>()
    .mockResolvedValueOnce(page([row(2, "first")], 0, 10, true))
    .mockResolvedValueOnce(page([], 10, 10))
    .mockImplementationOnce(() => historical.promise)
    .mockResolvedValueOnce(page([row(11, "moved", 2)], 10, 11))
    .mockResolvedValueOnce(page([], 11, 11));
  const client = new TraceClient({
    read,
    subscribe(next) {
      listener = next;
      expect(read).not.toHaveBeenCalled();
      return vi.fn();
    },
  });
  try {
    await client.open({ conversationId: "c" });
    const more = client.loadMore();
    listener(event(11, "moved"));
    historical.resolve(page([], 2, 10));
    await more;
    expect(read).toHaveBeenNthCalledWith(3, { conversationId: "c", after: 2, through: 10, limit: 50 });
    expect(read).toHaveBeenNthCalledWith(4, { conversationId: "c", after: 10, limit: 50 });
    expect(client.getSnapshot().items.map((value) => value.item.itemId)).toEqual(["first", "moved"]);
    expect(client.getSnapshot().items[1]?.item.revision).toBe(2);
    expect(client.getSnapshot().error).toBeUndefined();
  } finally {
    client.close();
  }
});
it("retains newer live data when a historical page carries an older revision of the same native item", async () => {
  let listener!: (event: RuntimeEventEnvelope) => void;
  const read = vi
    .fn<TraceSource["read"]>()
    .mockResolvedValueOnce(page([row(2, "first")], 0, 10, true))
    .mockResolvedValueOnce(page([], 10, 10))
    .mockResolvedValueOnce(page([row(11, "item", 3)], 10, 11))
    .mockResolvedValueOnce(page([row(5, "item", 1)], 2, 10))
    .mockResolvedValueOnce(page([], 11, 11));
  const client = new TraceClient({
    read,
    subscribe(next) {
      listener = next;
      return vi.fn();
    },
  });
  try {
    await client.open({ conversationId: "c" });
    listener(event(11));
    await client.refresh();
    await client.loadMore();
    expect(client.getSnapshot().items.find((value) => value.item.itemId === "item")?.item.revision).toBe(3);
    expect(client.getSnapshot().error).toBeUndefined();
  } finally {
    client.close();
  }
});
it("discards late responses after switching scope and allows an explicit retry after an initial read failure", async () => {
  const old = deferred<TracePage>();
  const read = vi
    .fn<TraceSource["read"]>()
    .mockImplementationOnce(() => old.promise)
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(page([row(3, "new", 1, "other")], 0, 3, false, "other"))
    .mockResolvedValueOnce(page([], 3, 3, false, "other"));
  const client = new TraceClient({ read });
  try {
    const first = client.open({ conversationId: "c" });
    await client.open({ conversationId: "other" });
    expect(client.getSnapshot().error).toBe("offline");
    old.resolve(page([row(2, "late")], 0, 2));
    await first;
    expect(client.getSnapshot().items).toEqual([]);
    await client.refresh();
    expect(client.getSnapshot().error).toBeUndefined();
    expect(client.getSnapshot().items[0]?.item.itemId).toBe("new");
  } finally {
    client.close();
  }
});
it("does not lose synchronous state subscription notifications or accept malformed/foreign pages", async () => {
  const read = vi
    .fn<TraceSource["read"]>()
    .mockResolvedValueOnce(page([row(2)], 0, 2))
    .mockResolvedValueOnce(page([], 2, 2));
  const client = new TraceClient({
    read,
    subscribe(_event, refresh) {
      refresh();
      return vi.fn();
    },
  });
  try {
    await client.open({ conversationId: "c" });
    expect(client.getSnapshot().items).toHaveLength(1);
    read.mockResolvedValueOnce({ ...page([], 2, 2), conversationId: "foreign" });
    await client.refresh();
    expect(client.getSnapshot().error).toContain("身份或游标");
    expect(client.getSnapshot().items).toHaveLength(1);
  } finally {
    client.close();
  }
});
it("keeps worker polling independent of primary SSE and fences late reads after its connection generation changes", async () => {
  vi.useFakeTimers();
  const bridge = makeBridge().bridge,
    pending = deferred<TracePage>();
  const primaryEvents = vi.spyOn(bridge, "onRuntimeEvent");
  let current = true;
  bridge.remoteConversationTraces.mockImplementationOnce(() => pending.promise);
  const source = remoteTraceSource(bridge, { hostId: "host", instanceId: "instance" }, () => current);
  expect(source.subscribe).toBeUndefined();
  const client = new TraceClient(source);
  try {
    const open = client.open({ conversationId: "c" });
    current = false;
    pending.resolve(page([row(2)], 0, 2));
    await open;
    expect(client.getSnapshot().items).toEqual([]);
    expect(client.getSnapshot().error).toContain("连接已变化");
    expect(primaryEvents).not.toHaveBeenCalled();
    client.close();
    await vi.advanceTimersByTimeAsync(4000);
    expect(bridge.remoteConversationTraces).toHaveBeenCalledTimes(1);
  } finally {
    client.close();
    vi.useRealTimers();
  }
});
it("checks the immutable primary instance again after a pending read", async () => {
  const bridge = makeBridge().bridge,
    pending = deferred<TracePage>();
  bridge.state
    .mockResolvedValueOnce({ status: "ready", instanceId: "one" })
    .mockResolvedValueOnce({ status: "ready", instanceId: "two" });
  bridge.conversationTraces.mockReturnValue(pending.promise);
  const source = primaryTraceSource(bridge, "one"),
    read = source.read({ conversationId: "c" });
  await Promise.resolve();
  pending.resolve(page([], 0, 0));
  await expect(read).rejects.toThrow("主 Server 连接已变化");
});

it("negotiates activity once and falls back to the default legacy DTO only on unsupported query", async () => {
  const read = vi
    .fn<TraceSource["read"]>()
    .mockRejectedValueOnce(Object.assign(Error("unsupported"), { statusCode: 400 }))
    .mockResolvedValueOnce(page([row(2)], 0, 10))
    .mockResolvedValue(page([], 10, 10));
  const client = new TraceClient({ read });
  try {
    await client.open({ conversationId: "c" });
    await client.refresh();
    expect(read.mock.calls.filter(([query]) => query.activity === 1)).toHaveLength(1);
    expect(client.getSnapshot().items).toHaveLength(1);
    expect(client.getSnapshot().error).toBeUndefined();
  } finally {
    client.close();
  }
});
