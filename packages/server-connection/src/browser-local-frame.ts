import { EventEmitter } from "node:events";
import type { Socket } from "node:net";
export const authenticatedFrameLimit = 13 * 1024 * 1024;
/** Length-prefixed UTF-8 JSON; never interprets a frame as a route or filesystem operation. */
export class LocalBrowserFrames extends EventEmitter {
  private buffer = Buffer.alloc(0);
  private expected?: number;
  private limit = 16384;
  private ended = false;
  constructor(readonly socket: Socket) {
    super();
    socket.on("data", (chunk: Buffer) => this.receive(chunk));
    socket.on("error", () => this.close());
    socket.on("close", () => this.close());
    socket.on("end", () => this.close());
  }
  get connected() {
    return !this.ended && !this.socket.destroyed;
  }
  authenticate() {
    this.limit = authenticatedFrameLimit;
  }
  send(value: unknown, callback: (error: Error | null) => void = () => {}) {
    if (!this.connected) {
      callback(Error("Local browser channel disconnected"));
      return;
    }
    let bytes: Buffer;
    try {
      bytes = Buffer.from(JSON.stringify(value), "utf8");
    } catch {
      callback(Error("Invalid local browser frame"));
      this.close();
      return;
    }
    if (bytes.length > this.limit || this.socket.writableLength + bytes.length + 4 > 2 * authenticatedFrameLimit) {
      callback(Error("Local browser frame budget exceeded"));
      this.close();
      return;
    }
    const header = Buffer.alloc(4);
    header.writeUInt32BE(bytes.length);
    this.socket.write(Buffer.concat([header, bytes]), (error) => callback(error ?? null));
  }
  private receive(chunk: Buffer) {
    if (!this.connected) return;
    if (this.buffer.length + chunk.length > this.limit + 65540) {
      this.close();
      return;
    }
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.connected) {
      if (this.expected === undefined) {
        if (this.buffer.length < 4) return;
        this.expected = this.buffer.readUInt32BE(0);
        this.buffer = this.buffer.subarray(4);
        if (!this.expected || this.expected > this.limit) {
          this.close();
          return;
        }
      }
      if (this.buffer.length < this.expected) return;
      const bytes = this.buffer.subarray(0, this.expected);
      this.buffer = this.buffer.subarray(this.expected);
      this.expected = undefined;
      let value: unknown;
      try {
        value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      } catch {
        this.close();
        return;
      }
      this.emit("frame", value);
    }
  }
  close() {
    if (this.ended) return;
    this.ended = true;
    this.buffer = Buffer.alloc(0);
    this.socket.destroy();
    this.emit("disconnect");
  }
}
