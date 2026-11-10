import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RuntimeHost } from "./runtime-host.js";
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function fixture(mode = "normal") {
  const directory = await mkdtemp(join(tmpdir(), `cwb-desktop-${mode}-`));
  const host = new RuntimeHost({
    nodeExecutable: process.execPath,
    serverEntry: fileURLToPath(new URL("../test/fixtures/runtime.mjs", import.meta.url)),
    dataDirectory: directory,
    tokenFile: join(directory, "token"),
    startupTimeoutMs: 500,
    stopTimeoutMs: 1000,
  });
  cleanup.push(async () => {
    await host.stop();
    await rm(directory, { recursive: true, force: true });
  });
  return { host, directory };
}
describe("owned external-Node service", () => {
  it("starts over process IPC and relays only application state/events", async () => {
    const { host } = await fixture();
    const events = vi.fn();
    host.on("runtime-event", events);
    await host.start();
    expect(host.state()).toEqual({ status: "ready" });
    expect(await host.snapshot()).toMatchObject({ healthy: true, sequence: 7 });
    await vi.waitFor(() => expect(events).toHaveBeenCalled());
    expect(events.mock.calls[0][0].sequence).toBe(8);
    expect(JSON.stringify(host.state())).not.toContain("fixture-token");
    await host.stop();
  });
  it("propagates a shutdown rejection immediately and permits retry without killing the process", async () => {
    const { host } = await fixture("reject-stop");
    await host.start();
    await expect(host.stop()).rejects.toThrow("服务无法确认");
    expect(await host.snapshot()).toMatchObject({ healthy: true });
    await host.stop();
  });
  it("confirms startup rollback terminates the newly owned child", async () => {
    const { host, directory } = await fixture("slow-start");
    await expect(host.start()).rejects.toThrow("启动超时");
    const pid = Number(await readFile(join(directory, "owned.pid"), "utf8"));
    expect(() => process.kill(pid, 0)).toThrow();
    expect(host.state().status).toBe("failed");
  });
  it("reports invalid system-Node configuration rather than remaining in starting state", async () => {
    const host = new RuntimeHost({
      nodeExecutable: "node",
      serverEntry: "/missing",
      dataDirectory: "/tmp",
      tokenFile: "/tmp/no-token",
    });
    await expect(host.start()).rejects.toThrow("CWB_NODE_EXECUTABLE");
    expect(host.state().status).toBe("failed");
  });
});
