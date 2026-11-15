import { EventEmitter } from "node:events";
import { it, expect, vi } from "vitest";
import type { ServerResponse } from "node:http";
import type { DashboardHost } from "./host.js";
import { DashboardEvents } from "./events.js";
class Response extends EventEmitter {
  writableLength = 0;
  writableEnded = false;
  frames: string[] = [];
  blocked = false;
  destroyed = false;
  writeHead() {}
  flushHeaders() {}
  write(frame: string) {
    this.frames.push(frame);
    return !this.blocked;
  }
  end() {
    this.writableEnded = true;
  }
  destroy() {
    this.destroyed = true;
  }
}
const fixture = () => {
  const host = Object.assign(new EventEmitter(), { state: () => ({ status: "ready", ownership: "attached" }) }),
    events = new DashboardEvents(host as DashboardHost, 0);
  return { host, events };
};
const event = (sequence: number, text = "event") => ({
  sequence,
  event: { type: "execution.output", conversationId: "c", executionId: "e", text },
});
it("replays only newer cursors, fans out independently and cleans comment heartbeat timers", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const { host, events } = fixture();
  try {
    host.emit("runtime-event", event(1));
    const a = new Response(),
      b = new Response();
    const closed = vi.fn();
    events.open(a as unknown as ServerResponse, 1, closed);
    events.open(b as unknown as ServerResponse, 0, vi.fn());
    expect(a.frames.join("")).not.toContain("id: 1");
    expect(b.frames.join("")).toContain("id: 1");
    a.blocked = true;
    host.emit("runtime-event", event(2));
    a.writableLength = 2_000_000;
    host.emit("runtime-event", event(3));
    expect(a.destroyed).toBe(true);
    expect(closed).toHaveBeenCalledOnce();
    expect(b.frames.join("")).toContain("id: 3");
    await vi.advanceTimersByTimeAsync(15000);
    expect(b.frames.at(-1)).toBe(": keepalive\n\n");
    events.close();
    expect(vi.getTimerCount()).toBe(0);
    expect(host.listenerCount("state")).toBe(0);
    expect(host.listenerCount("runtime-event")).toBe(0);
  } finally {
    events.close();
    vi.useRealTimers();
  }
});
it("requires a new snapshot after either event-count or byte-budget eviction", () => {
  for (const bytes of [false, true]) {
    const { host, events } = fixture();
    try {
      if (bytes) for (let n = 1; n <= 17; n++) host.emit("runtime-event", event(n, "x".repeat(512_000)));
      else for (let n = 1; n <= 1001; n++) host.emit("runtime-event", event(n));
      const response = new Response();
      events.open(response as unknown as ServerResponse, 0, vi.fn());
      expect(response.frames[0]).toContain("event: reset");
      expect(response.frames[0]).toContain("snapshot-required");
      expect(response.frames[1]).toContain("event: state");
    } finally {
      events.close();
    }
  }
});

it("uses explicit snapshot reset for oversized live events and replay bursts instead of reconnecting into the same large frame", () => {
  const { host, events } = fixture();
  try {
    const live = new Response();
    events.open(live as unknown as ServerResponse, 0, vi.fn());
    host.emit("runtime-event", event(1, "x".repeat(2_100_000)));
    expect(live.destroyed).toBe(false);
    expect(live.frames.join("")).toContain("event: reset");
    expect(live.frames.join("")).not.toContain("id: 1");
    for (let n = 2; n <= 4; n++) host.emit("runtime-event", event(n, "x".repeat(512_000)));
    const replay = new Response();
    events.open(replay as unknown as ServerResponse, 1, vi.fn());
    expect(replay.frames[0]).toContain("snapshot-required");
    expect(replay.destroyed).toBe(false);
  } finally {
    events.close();
  }
});

it("stops delivering events as soon as a session expires, even before periodic cleanup", () => {
  const { host, events } = fixture();
  let authorized = true;
  try {
    const response = new Response(),
      closed = vi.fn();
    events.open(response as unknown as ServerResponse, 0, closed, () => authorized);
    authorized = false;
    host.emit("runtime-event", event(1, "private-after-expiry"));
    expect(closed).toHaveBeenCalledOnce();
    expect(response.frames.join("")).not.toContain("private-after-expiry");
  } finally {
    events.close();
  }
});
