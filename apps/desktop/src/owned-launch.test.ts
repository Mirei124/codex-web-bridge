import { mkdtemp, readFile, writeFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { RuntimeHost, type RuntimeHostOptions } from "./runtime-host.js";
const sourceFixture = fileURLToPath(new URL("../test/fixtures/runtime.mjs", import.meta.url));
it("runs a literal standalone executable with no script prefix, retains owned IPC and retries strict stop", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cwb-single-reject-stop-")),
    executable = join(directory, "服务 $() literal.mjs");
  // A controlled executable fixture tests argv/IPC. Real native SEA is validated separately.
  await writeFile(executable, `#!${process.execPath}\n` + (await readFile(sourceFixture, "utf8")), { mode: 0o700 });
  const host = new RuntimeHost({
    launch: { kind: "single-executable", executable },
    dataDirectory: directory,
    tokenFile: join(directory, "token"),
    startupTimeoutMs: 1500,
    stopTimeoutMs: 1000,
  });
  try {
    await host.start();
    expect(host.state()).toMatchObject({ status: "ready", ownership: "owned" });
    const args = JSON.parse(await readFile(join(directory, "launch.json"), "utf8"));
    expect(args).toEqual([
      "--data-dir",
      directory,
      "--token-file",
      join(directory, "token"),
      "--bind",
      "127.0.0.1",
      "--port",
      "0",
    ]);
    const pid = Number(await readFile(join(directory, "owned.pid"), "utf8"));
    await expect(host.stop()).rejects.toThrow("所有执行已停止");
    expect(() => process.kill(pid, 0)).not.toThrow();
    expect(host.state()).toMatchObject({ status: "failed", serviceOnline: true });
    expect(await host.snapshot()).toMatchObject({ healthy: true });
    await host.stop();
    expect(() => process.kill(pid, 0)).toThrow();
  } finally {
    await host.stop();
    await rm(directory, { recursive: true, force: true });
  }
});
it("rejects mixed, incomplete or nonliteral owned launch paths before spawning or writing data", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cwb-launch-invalid-"));
  const source = { nodeExecutable: process.execPath, serverEntry: sourceFixture },
    single = { kind: "single-executable", executable: "/missing/program" };
  try {
    for (const option of [
      { ...source, launch: single },
      { ...source, launch: undefined },
      { launch: { ...single, serverEntry: sourceFixture } },
      { launch: { ...single, unexpected: true } },
      { launch: { kind: "auto", executable: "/missing/program" } },
      { launch: {} },
      { launch: null },
      { launch: { ...single, executable: "relative" } },
      { launch: { ...single, executable: "/bad\npath" } },
      { launch: { ...single, executable: "/bad\0path" } },
      { ...source, serverEntry: "relative.mjs" },
      { ...source, nodeExecutable: "node" },
      { ...source, dataDirectory: "relative" },
      { ...source, tokenFile: "relative" },
      { ...source, codexExecutable: "/bad\0program" },
      { ...source, claudeExecutable: "/bad\nprogram" },
    ]) {
      const host = new RuntimeHost({
        dataDirectory: directory,
        tokenFile: join(directory, "token"),
        ...option,
      } as RuntimeHostOptions);
      try {
        await expect(host.start()).rejects.toMatchObject({ statusCode: 400 });
        expect(host.state().status).toBe("failed");
        expect(await readdir(directory)).toEqual([]);
      } finally {
        await host.stop();
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
