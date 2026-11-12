import { afterEach, expect, it, vi } from "vitest";
import { makeBridge, deferred } from "../test-bridge";
import { GroupsClient } from "./groups-client";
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
