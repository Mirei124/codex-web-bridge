import { once } from "node:events";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { StdioCodexTransport } from "../src/index.js";

const fixture = fileURLToPath(new URL("./fixtures/process-tree.mjs", import.meta.url));

describe.skipIf(process.platform === "win32")("owned Codex process group", () => {
  it("stops an inherited child even after the app-server itself has exited", async () => {
    const transport = new StdioCodexTransport(process.execPath, tmpdir(), [fixture]);
    transport.on("error", () => {});
    const exited = once(transport.child, "exit");
    try {
      const [line] = await once(transport, "message");
      const childPid = JSON.parse(line).childPid as number;
      await exited;
      expect(transport.child.exitCode).toBe(0);
      expect(() => process.kill(childPid, 0)).not.toThrow();
      await transport.stop();
      expect(() => process.kill(childPid, 0)).toThrow();
      await transport.stop();
    } finally {
      await transport.stop();
    }
  });

  it("escalates when the owned process ignores the initial termination request", async () => {
    const transport = new StdioCodexTransport(process.execPath, tmpdir(), [fixture, "resist"]);
    transport.on("error", () => {});
    try {
      await once(transport, "message");
      await transport.stop();
      expect(transport.child.signalCode).toBe("SIGKILL");
    } finally {
      await transport.stop();
    }
  }, 10000);

  it("propagates signalling failure and permits a later confirmed stop", async () => {
    const transport = new StdioCodexTransport(process.execPath, tmpdir(), [fixture, "resist"]);
    transport.on("error", () => {});
    try {
      await once(transport, "message");
      const actualKill = process.kill.bind(process);
      const kill = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
        if (pid === -transport.child.pid! && signal === "SIGTERM")
          throw Object.assign(new Error("Controlled signal rejection"), { code: "EPERM" });
        return actualKill(pid, signal);
      });
      try {
        await expect(transport.stop()).rejects.toThrow("Controlled signal rejection");
        expect(transport.child.exitCode).toBeNull();
      } finally {
        kill.mockRestore();
      }
      await transport.stop();
      expect(transport.child.signalCode).toBe("SIGKILL");
    } finally {
      await transport.stop();
    }
  }, 10000);
});
