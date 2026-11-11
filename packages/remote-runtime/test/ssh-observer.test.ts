import { it, expect, vi } from "vitest";
import { EventEmitter } from "node:events";
const state = vi.hoisted(() => ({ clients: [] as EventEmitter[] }));
vi.mock("ssh2", () => ({
  Client: class extends EventEmitter {
    constructor() {
      super();
      state.clients.push(this);
    }
    connect() {
      queueMicrotask(() => this.emit("ready"));
      return this;
    }
    end() {
      return this;
    }
  },
}));
import { SshConnection } from "../src/index.js";
it("does not let the late close of a replaced SSH client disconnect its replacement", async () => {
  const ssh = new SshConnection({}),
    listener = vi.fn();
  ssh.onDisconnect(listener);
  await ssh.connect();
  const first = state.clients[0];
  ssh.close();
  await ssh.connect();
  first.emit("close");
  expect(listener).not.toHaveBeenCalled();
  state.clients[1].emit("close");
  expect(listener).toHaveBeenCalledTimes(1);
});
