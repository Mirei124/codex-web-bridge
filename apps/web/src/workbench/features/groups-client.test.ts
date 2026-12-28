import { afterEach, expect, it, vi } from "vitest";
import { makeBridge, deferred } from "../test-bridge";
import { groupIntentWithMentionRanges, GroupsClient } from "./groups-client";
afterEach(() => vi.useRealTimers());
it("polls only read projections and stops when its view is released", async () => {
  vi.useFakeTimers();
  const { bridge } = makeBridge(),
    client = new GroupsClient(bridge);
  const stop = client.watch();
  await Promise.resolve();
  await Promise.resolve();
  await vi.advanceTimersByTimeAsync(3100);
  expect(bridge.groups.mock.calls.length).toBeGreaterThan(1);
  expect(bridge.createGroup).not.toHaveBeenCalled();
  expect(bridge.postGroupMessage).not.toHaveBeenCalled();
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
  expect(bridge.startRemoteHost).not.toHaveBeenCalled();
  const count = bridge.groups.mock.calls.length;
  stop();
  await vi.advanceTimersByTimeAsync(6000);
  expect(bridge.groups).toHaveBeenCalledTimes(count);
});
it("ignores stale directory reads rather than replacing a newer view", async () => {
  const { bridge } = makeBridge(),
    client = new GroupsClient(bridge),
    late = deferred<Awaited<ReturnType<typeof bridge.groups>>>();
  bridge.groups
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce([{ id: "new", name: "new", mode: "mentions", revision: 1, paused: false }]);
  const first = client.reload();
  await client.reload();
  late.resolve([{ id: "old", name: "old", mode: "mentions", revision: 1, paused: false }]);
  await first;
  expect(client.getSnapshot().groups[0].id).toBe("new");
});

it("only acknowledges an observed sequence for the current Server and never replays an automatic write", async () => {
  const { bridge } = makeBridge();
  bridge.groupSidebar.mockResolvedValue([
    {
      group: { id: "g", name: "群", mode: "mentions", paused: false, revision: 1 },
      preferences: { pinned: false, muted: true, archived: false, readThrough: 2 },
      latest: { sequence: 12, author: "member", createdAt: "2026-12-28T01:00:00Z", text: "消息" },
      unread: 2,
      members: [],
      running: false,
      pending: true,
    },
  ]);
  bridge.updateGroupSidebar.mockRejectedValueOnce(Error("reply lost"));
  const client = new GroupsClient(bridge);
  const stop = client.watch(undefined, "new");
  await client.reload();
  client.markViewed("old", "g", 12);
  client.markViewed("new", "g", 2);
  expect(bridge.updateGroupSidebar).not.toHaveBeenCalled();
  client.markViewed("new", "g", 8);
  client.markViewed("new", "g", 8);
  await client.reload();
  client.markViewed("new", "g", 8);
  expect(bridge.updateGroupSidebar).toHaveBeenCalledExactlyOnceWith({ groupId: "g", patch: { readThrough: 8 } });
  expect(client.getSnapshot().sidebar[0].pending).toBe(true);
  stop();
});

it("uses actionable group-read feedback for Server failures while retaining explicit rejections", async () => {
  const { bridge } = makeBridge();
  const client = new GroupsClient(bridge);
  bridge.groupSidebar.mockRejectedValueOnce(Object.assign(Error("Runtime operation failed"), { statusCode: 500 }));
  await expect(client.reload()).rejects.toMatchObject({
    statusCode: 500,
    message: "无法读取群聊，请检查主服务后重新读取。",
  });
  expect(client.getSnapshot().error).toBe("无法读取群聊，请检查主服务后重新读取。");
  bridge.groupSidebar.mockRejectedValueOnce(Object.assign(Error("禁止读取群聊"), { statusCode: 403 }));
  await expect(client.reload()).rejects.toThrow("禁止读取群聊");
  expect(client.getSnapshot().error).toBe("禁止读取群聊");
});

it("retains normal inline coordinates but leaves an oversized envelope on the original publication intent", () => {
  const intent = { groupId: "g", id: "m", text: "@甲", mentions: ["member"], quoteMessageId: "quote" };
  const range = { memberId: "member", start: 0, end: 2 };
  expect(groupIntentWithMentionRanges(intent, [range])).toEqual({ ...intent, mentionRanges: [range] });
  const repeated = "@甲 ".repeat(50_000);
  const large = { ...intent, text: repeated, knowledgeReferences: ["file.md"] };
  const ranges = Array.from({ length: 50_000 }, (_, index) => ({
    ...range,
    start: index * 3,
    end: index * 3 + 2,
  }));
  expect(groupIntentWithMentionRanges(large, ranges)).toBe(large);
});

it("retains valid concurrent reads for different group tabs and rejects an old primary reply", async () => {
  const { bridge } = makeBridge();
  const client = new GroupsClient(bridge);
  const snapshot = (id: string) => ({
    group: { id, name: id, mode: "mentions" as const, revision: 1, paused: false },
    members: [],
    deliveries: [],
    messages: [],
    capabilities: { localMentions: true, crossDevice: true, memberTools: true, automaticRouting: true } as const,
  });
  const first = deferred<ReturnType<typeof snapshot>>();
  bridge.groupSnapshot.mockReturnValueOnce(first.promise).mockResolvedValueOnce(snapshot("second"));
  const fromFirst = client.reload("first");
  await client.reload("second");
  first.resolve(snapshot("first"));
  await fromFirst;
  expect(Object.keys(client.getSnapshot().snapshots).sort()).toEqual(["first", "second"]);

  const old = deferred<ReturnType<typeof snapshot>>();
  bridge.groupSnapshot.mockReturnValueOnce(old.promise);
  const previous = client.reload("from-old-primary");
  const stop = client.watch(undefined, "new-primary");
  old.resolve(snapshot("from-old-primary"));
  await previous;
  expect(client.getSnapshot().snapshots).toEqual({});
  stop();
});

it("refreshes the open group on foreground return without waiting for the background poll", async () => {
  vi.useFakeTimers();
  const { bridge } = makeBridge();
  const client = new GroupsClient(bridge);
  const stop = client.watch(undefined, "primary", document);
  await vi.advanceTimersByTimeAsync(0);
  window.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(0);
  expect(bridge.groupSidebar).toHaveBeenCalledTimes(2);
  stop();
  window.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(0);
  expect(bridge.groupSidebar).toHaveBeenCalledTimes(2);
});
