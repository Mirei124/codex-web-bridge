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

  it.each(["SIGTERM", 0] as const)(
    "confirms transient EPERM on %s only after exit and ESRCH",
    async (blockedSignal) => {
      const transport = new StdioCodexTransport(process.execPath, tmpdir(), ["-e", "setInterval(() => {}, 1000)"]);
      transport.on("error", () => {});
      await once(transport, "open");
      const pid = transport.child.pid!;
      const actual = process.kill.bind(process);
      let refused = false;
      const kill = vi.spyOn(process, "kill").mockImplementation((target, signal) => {
        if (target === -pid && signal === blockedSignal && !refused) {
          refused = true;
          if (blockedSignal === "SIGTERM") actual(pid, "SIGTERM");
          throw Object.assign(Error("transient permission"), { code: "EPERM" });
        }
        return actual(target, signal);
      });
      try {
        await transport.stop();
        expect(refused).toBe(true);
        expect(transport.child.signalCode).toBe("SIGTERM");
        expect(kill.mock.calls.filter(([target, signal]) => target === -pid && signal !== 0)).toEqual([
          [-pid, "SIGTERM"],
        ]);
      } finally {
        kill.mockRestore();
        await transport.stop();
      }
    },
  );

  it("does not treat an exited leader as exit of a still-live group after a permission error", async () => {
    const transport = new StdioCodexTransport(process.execPath, tmpdir(), [fixture]);
    transport.on("error", () => {});
    const exited = once(transport.child, "exit");
    const [line] = await once(transport, "message");
    const childPid = JSON.parse(line).childPid as number;
    await exited;
    const pid = transport.child.pid!;
    const actual = process.kill.bind(process);
    const refusal = Object.assign(Error("group permission"), { code: "EPERM" });
    const kill = vi.spyOn(process, "kill").mockImplementation((target, signal) => {
      if (target === -pid && signal === "SIGTERM") throw refusal;
      return actual(target, signal);
    });
    try {
      await expect(transport.stop()).rejects.toBe(refusal);
      expect(() => actual(childPid, 0)).not.toThrow();
      expect(kill.mock.calls.filter(([target, signal]) => target === -pid && signal !== 0)).toEqual([
        [-pid, "SIGTERM"],
      ]);
    } finally {
      kill.mockRestore();
      await transport.stop();
    }
  });

  it("keeps a stop unconfirmed when group inspection remains forbidden after child exit", async () => {
    const transport = new StdioCodexTransport(process.execPath, tmpdir(), ["-e", "setInterval(() => {}, 1000)"]);
    transport.on("error", () => {});
    await once(transport, "open");
    const pid = transport.child.pid!;
    const actual = process.kill.bind(process);
    const refusal = Object.assign(Error("cannot inspect group"), { code: "EPERM" });
    const kill = vi.spyOn(process, "kill").mockImplementation((target, signal) => {
      if (target === -pid && signal === 0) throw refusal;
      return actual(target, signal);
    });
    try {
      await expect(transport.stop()).rejects.toBe(refusal);
      expect(transport.child.signalCode).toBe("SIGTERM");
      expect(kill.mock.calls.filter(([target, signal]) => target === -pid && signal !== 0)).toEqual([
        [-pid, "SIGTERM"],
      ]);
    } finally {
      kill.mockRestore();
      await transport.stop();
    }
  });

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

  it("reports a signal failure after an oversized frame without throwing out of the stream callback", async () => {
    const transport = new StdioCodexTransport(process.execPath, tmpdir(), ["-e", "setInterval(() => {}, 1000)"]);
    const errors: Error[] = [];
    transport.on("error", (error) => errors.push(error));
    try {
      await once(transport, "open");
      const actualKill = process.kill.bind(process);
      const kill = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
        if (pid === -transport.child.pid! && signal === "SIGTERM")
          throw Object.assign(new Error("Controlled signal rejection"), { code: "EPERM" });
        return actualKill(pid, signal);
      });
      try {
        expect(() => transport.child.stdout.emit("data", "x".repeat(8 * 1024 * 1024 + 1))).not.toThrow();
        expect(errors.map((error) => error.message)).toEqual([
          "Codex stdio frame exceeds size limit",
          "Controlled signal rejection",
        ]);
        await expect(transport.stop()).rejects.toThrow("Controlled signal rejection");
      } finally {
        kill.mockRestore();
      }
    } finally {
      await transport.stop();
    }
  });
});
