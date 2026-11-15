import type { ServerResponse } from "node:http";
import type { RuntimeEventEnvelope } from "@cwb/runtime-core";
import type { DashboardHost } from "./host.js";
/** A single upstream subscription fans out without allowing a slow browser to block it. */
export class DashboardEvents {
  private cache: { event: RuntimeEventEnvelope; frame: string; bytes: number }[] = [];
  private bytes = 0;
  private floor: number;
  private cursor: number;
  private streams = new Set<{ response: ServerResponse; close(): void; write(frame: string): void }>();
  constructor(
    private readonly host: DashboardHost,
    initialSequence: number,
  ) {
    this.floor = this.cursor = initialSequence;
    host.on("runtime-event", this.event);
    host.on("state", this.state);
  }
  private event = (event: RuntimeEventEnvelope) => {
    if (event.sequence <= this.cursor) return;
    this.cursor = event.sequence;
    const frame = `event: runtime\nid: ${event.sequence}\ndata: ${JSON.stringify(event)}\n\n`,
      bytes = Buffer.byteLength(frame);
    if (bytes > 1_000_000) {
      this.cache = [];
      this.bytes = 0;
      this.floor = this.cursor;
      for (const stream of this.streams) stream.write(this.resetFrame());
      this.state();
      return;
    }
    this.cache.push({ event, frame, bytes });
    this.bytes += bytes;
    while (this.cache.length > 1000 || this.bytes > 8_000_000) {
      const old = this.cache.shift()!;
      this.bytes -= old.bytes;
      this.floor = old.event.sequence;
    }
    for (const stream of this.streams) stream.write(frame);
  };
  private resetFrame() {
    return `event: reset\ndata: ${JSON.stringify({ sequence: this.cursor, reason: "snapshot-required" })}\n\n`;
  }
  private state = () => {
    const frame = `event: state\ndata: ${JSON.stringify(this.host.state())}\n\n`;
    for (const stream of this.streams) stream.write(frame);
  };
  open(
    response: ServerResponse,
    after: number,
    onClose: () => void,
    authorized: () => boolean = () => true,
  ): () => void {
    let closed = false,
      blocked = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      this.streams.delete(stream);
      response.off("drain", drained);
      response.off("close", cleanup);
      response.end();
      onClose();
    };
    const write = (frame: string) => {
      if (closed) return;
      if (!authorized()) {
        cleanup();
        return;
      }
      // A healthy socket can briefly need a drain. Bound its queue rather than
      // dropping the very next control frame after one large write.
      if (response.writableLength + Buffer.byteLength(frame) > 2_000_000) {
        cleanup();
        response.destroy();
        return;
      }
      blocked = !response.write(frame);
    };
    const drained = () => {
      blocked = false;
    };
    const stream = { response, close: cleanup, write };
    const heartbeat = setInterval(() => {
      if (blocked && response.writableLength > 0) {
        cleanup();
        response.destroy();
      } else write(": keepalive\n\n");
    }, 15000);
    heartbeat.unref();
    response.on("drain", drained);
    response.once("close", cleanup);
    this.streams.add(stream);
    response.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    });
    response.flushHeaders();
    const replay = this.cache.filter((item) => item.event.sequence > after);
    if (after < this.floor || after > this.cursor || replay.reduce((size, item) => size + item.bytes, 0) > 1_000_000) {
      write(this.resetFrame());
    } else for (const item of replay) write(item.frame);
    write(`event: state\ndata: ${JSON.stringify(this.host.state())}\n\n`);
    return cleanup;
  }
  close() {
    this.host.off("runtime-event", this.event);
    this.host.off("state", this.state);
    for (const stream of this.streams) stream.close();
    this.cache = [];
    this.bytes = 0;
  }
}
