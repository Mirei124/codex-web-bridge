import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScopedCdp } from "./scoped-cdp.js";

const control = vi.hoisted(() => ({
  calls: [] as { args: string[]; options: any }[],
  mode: "normal",
  pid: 100000,
  nativeAlive: false,
  directory: "",
  session: "",
}));
vi.mock("node:child_process", () => ({
  spawn: vi.fn((_exe: string, args: string[], options: any) => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      pid: ++control.pid,
      kill: vi.fn(),
    });
    child.kill.mockImplementation(() => {
      queueMicrotask(() => child.emit("exit", null, "SIGTERM"));
      return true;
    });
    control.calls.push({ args, options });
    queueMicrotask(() => {
      if (args.includes("connect")) {
        control.nativeAlive = true;
        control.directory = options.env.AGENT_BROWSER_SOCKET_DIR;
        control.session = options.env.AGENT_BROWSER_SESSION;
        if (control.mode === "latebootstrap") return;
        writeFileSync(join(control.directory, `${control.session}.pid`), String(process.pid));
        writeFileSync(join(control.directory, `${control.session}.version`), "0.38.2");
        writeFileSync(join(control.directory, `${control.session}.sock`), "");
      }
      if (args[0] === "--version") child.stdout.write("agent-browser 0.38.2\n");
      else if (args.includes("connect") && control.mode === "connectlost") {
        child.emit("exit", 1);
        return;
      } else if (args.includes("click") && control.mode === "lost") {
        child.emit("exit", 1);
        return;
      } else if (args.includes("click") && control.mode === "hold") return;
      else
        child.stdout.write(
          JSON.stringify({
            success: true,
            data: args.includes("snapshot") ? { refs: { e1: { name: "Apply" } }, snapshot: "button" } : {},
          }),
        );
      child.emit("exit", 0);
    });
    return child;
  }),
}));
vi.mock("node:net", () => ({
  createConnection: vi.fn(() => {
    const socket = Object.assign(new EventEmitter(), {
      write: vi.fn((body: string) => {
        const request = JSON.parse(body);
        queueMicrotask(() => {
          if (control.mode === "shutdownfailed") {
            socket.emit("data", Buffer.from(JSON.stringify({ id: request.id, success: false }) + "\n"));
            return;
          }
          control.nativeAlive = false;
          for (const suffix of ["pid", "sock"]) unlinkSync(join(control.directory, `${control.session}.${suffix}`));
          socket.emit("data", Buffer.from(JSON.stringify({ id: request.id, success: true }) + "\n"));
        });
      }),
      end: vi.fn(),
      destroy: vi.fn(),
      setTimeout: vi.fn(),
    });
    queueMicrotask(() => socket.emit("connect"));
    return socket;
  }),
}));
import { AgentBrowserDriver } from "./agent-browser-driver.js";
import { BrowserHostError } from "./commands.js";

const drivers: AgentBrowserDriver[] = [];
afterEach(async () => {
  for (const driver of drivers.splice(0)) await driver.close();
  control.calls.length = 0;
  control.mode = "normal";
  vi.restoreAllMocks();
});
async function fixture(start = true) {
  vi.spyOn(process, "kill").mockImplementation(() => {
    if (control.nativeAlive) return true;
    throw Object.assign(Error("gone"), { code: "ESRCH" });
  });
  let fenced = false;
  const transport = {
    generation: "generation",
    endpoint: "ws://127.0.0.1:9999/private-generation",
    activate: vi.fn(),
    fence() {
      fenced = true;
    },
    assertGeneration(value: string) {
      if (fenced || value !== "generation") throw Error("old generation");
    },
  };
  const driver = new AgentBrowserDriver(transport as unknown as ScopedCdp, {
    executable: "/usr/bin/true",
    timeoutMs: 1000,
  });
  drivers.push(driver);
  if (start) await driver.start();
  return { driver, transport };
}
describe("owned native agent-browser driver", () => {
  it("pins each command to the private endpoint and owns a separate daemon/config/cwd", async () => {
    const { driver, transport } = await fixture();
    expect(transport.activate).toHaveBeenCalledWith("generation");
    await driver.run("generation", { kind: "snapshot" });
    const daemon = control.calls.find((call) => call.args.includes("connect"))!;
    const cli = control.calls.filter((call) => call.args[0] !== "--version" && !call.options.env.AGENT_BROWSER_DAEMON);
    expect(cli.length).toBe(2);
    for (const call of cli) {
      expect(call.args[call.args.indexOf("--cdp") + 1]).toBe(transport.endpoint);
      expect(call.options.cwd).toBe(daemon.options.cwd);
      expect(call.options.env.AGENT_BROWSER_SOCKET_DIR).toBe(daemon.options.cwd);
      expect(call.args[call.args.indexOf("--config") + 1]).toBe(join(daemon.options.cwd, "config.json"));
      expect(call.options.env.AGENT_BROWSER_PROVIDER).toBeUndefined();
    }
  });
  it("binds references to the latest snapshot ticket, even when native e1 is reused", async () => {
    const { driver } = await fixture();
    const first = await driver.run("generation", { kind: "snapshot" });
    const second = await driver.run("generation", { kind: "snapshot" });
    if (!("snapshotId" in first) || !("snapshotId" in second)) throw Error("missing snapshot ticket");
    expect(() => driver.run("generation", { kind: "click", ref: "@e1", snapshotId: first.snapshotId! })).toThrow(
      "引用已失效",
    );
    await driver.run("generation", { kind: "click", ref: "@e1", snapshotId: second.snapshotId! });
    expect(() => driver.run("generation", { kind: "click", ref: "@e1", snapshotId: second.snapshotId! })).toThrow();
  });
  it("invalidates snapshots after page navigation and never retries an unknown mutation", async () => {
    const { driver } = await fixture();
    const result = await driver.run("generation", { kind: "snapshot" });
    if (!("snapshotId" in result)) throw Error("missing ticket");
    control.mode = "lost";
    await expect(
      driver.run("generation", { kind: "click", ref: "@e1", snapshotId: result.snapshotId! }),
    ).rejects.toMatchObject({ outcome: "unknown" });
    expect(control.calls.filter((call) => call.args.includes("click"))).toHaveLength(1);
    const next = await driver.run("generation", { kind: "snapshot" });
    driver.invalidateRefs();
    if (!("snapshotId" in next)) throw Error("missing ticket");
    expect(() => driver.run("generation", { kind: "click", ref: "@e1", snapshotId: next.snapshotId! })).toThrow();
  });
  it("fences before stopping in-flight CLI and rejects new commands", async () => {
    const { driver, transport } = await fixture();
    const snapshot = await driver.run("generation", { kind: "snapshot" });
    if (!("snapshotId" in snapshot)) throw Error("missing ticket");
    control.mode = "hold";
    const action = driver.run("generation", { kind: "click", ref: "@e1", snapshotId: snapshot.snapshotId! });
    const failed = expect(action).rejects.toMatchObject({ outcome: "unknown" });
    await vi.waitFor(() => expect(control.calls.some((call) => call.args.includes("click"))).toBe(true));
    await driver.stop();
    await failed;
    expect(() => transport.assertGeneration("generation")).toThrow();
    expect(() => driver.run("generation", { kind: "snapshot" })).toThrow();
  });
  it("classifies a revocation after the native reply as unknown instead of not-sent", async () => {
    const { driver, transport } = await fixture();
    const snapshot = await driver.run("generation", { kind: "snapshot" });
    if (!("snapshotId" in snapshot)) throw Error("missing ticket");
    const live = transport.assertGeneration;
    let checks = 0;
    transport.assertGeneration = (generation: string) => {
      checks++;
      if (checks >= 3) throw new BrowserHostError("generation revoked");
      live(generation);
    };
    await expect(
      driver.run("generation", { kind: "click", ref: "@e1", snapshotId: snapshot.snapshotId! }),
    ).rejects.toMatchObject({ outcome: "unknown" });
    expect(control.calls.filter((call) => call.args.includes("click"))).toHaveLength(1);
  });
  it("cleans up a daemon created before the initial connect response was lost", async () => {
    const { driver } = await fixture(false);
    control.mode = "connectlost";
    await expect(driver.start()).rejects.toMatchObject({ outcome: "unknown" });
    expect(control.nativeAlive).toBe(false);
    expect(vi.mocked(process.kill).mock.calls.every((call) => call[1] === 0)).toBe(true);
  });
  it("keeps a failed daemon shutdown fenced, never kills its PID, and permits strict retry", async () => {
    const { driver, transport } = await fixture();
    control.mode = "shutdownfailed";
    await expect(driver.stop()).rejects.toThrow("未确认关闭");
    expect(control.nativeAlive).toBe(true);
    expect(() => transport.assertGeneration("generation")).toThrow();
    expect(vi.mocked(process.kill).mock.calls.every((call) => call[1] === 0)).toBe(true);
    control.mode = "normal";
    await driver.stop();
    expect(control.nativeAlive).toBe(false);
  });
  it("does not claim stop succeeded when bootstrap may create its PID after the CLI was interrupted", async () => {
    const { driver } = await fixture(false);
    control.mode = "latebootstrap";
    const starting = driver.start();
    const failedStart = expect(starting).rejects.toMatchObject({ outcome: "unknown" });
    await vi.waitFor(() => expect(control.calls.some((call) => call.args.includes("connect"))).toBe(true));
    await expect(driver.stop()).rejects.toMatchObject({ outcome: "unknown" });
    await failedStart;
    expect(control.nativeAlive).toBe(true);
    // Late bootstrap becomes observable; explicit cleanup can now prove shutdown.
    writeFileSync(join(control.directory, `${control.session}.pid`), String(process.pid));
    writeFileSync(join(control.directory, `${control.session}.version`), "0.38.2");
    writeFileSync(join(control.directory, `${control.session}.sock`), "");
    control.mode = "normal";
    await driver.stop();
    expect(control.nativeAlive).toBe(false);
    expect(control.calls.filter((call) => call.args.includes("connect"))).toHaveLength(1);
  });
});
