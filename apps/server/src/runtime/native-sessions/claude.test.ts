import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { resolveClaudeExecutable } from "@cwb/claude-runtime";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";

it("refuses unavailable native execution without creating an Agent, conversation or link", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-ns07-red-"));
  const store = new RuntimeStorage(join(root, "runtime.sqlite"));
  const runtime = new RuntimeService({
    store,
    claudeExecutable: join(root, "missing-cli"),
    agentDataDirectory: join(root, "owned", "agents"),
  });
  try {
    const input = { requestId: "native-start", cwd: root, projectId: null, input: "first" };
    const original = runtime.nativeClaude.start(input);
    expect(runtime.nativeClaude.start(input)).toBe(original);
    expect(() => runtime.nativeCodex.start(input)).toThrow(/已用于不同内容/);
    await expect(runtime.nativeCodex.stop(input.requestId)).rejects.toMatchObject({ statusCode: 404 });
    expect(() => runtime.nativeClaude.start({ ...input, input: "changed" })).toThrow();
    expect(await original.completion).toMatchObject({ state: "failed" });
    expect(runtime.nativeSessions.list()).toEqual([]);
    expect(store.agents()).toEqual([]);
    expect(store.conversations()).toEqual([]);
    expect(store.executions()).toEqual([]);
  } finally {
    await runtime.stopOwnedExecutions();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

const linux = process.platform === "linux";
it.skipIf(!linux || process.env.CWB_CLAUDE_NATIVE_SESSION_PROBE !== "1")(
  "runs and resumes an isolated original Claude session, then releases it to the CLI",
  () => runNativeClaudeProbe("normal"),
  60000,
);
it.skipIf(!linux || process.env.CWB_CLAUDE_BRANCH_PROBE !== "1")(
  "detects concurrent Claude branches before continuing the queued turn",
  () => runNativeClaudeProbe("branches"),
  120000,
);

it.skipIf(!linux || process.env.CWB_NATIVE_DAMAGED_IMAGE_PROBE !== "1")(
  "rejects damaged PNGs before sending through native Claude",
  () => runNativeClaudeProbe("images"),
  30000,
);

async function runNativeClaudeProbe(mode: "normal" | "branches" | "images") {
  const root = await mkdtemp(join(tmpdir(), "cwb-ns07-native-"));
  try {
    const executable = await resolveClaudeExecutable(process.env.CWB_CLAUDE_EXECUTABLE);
    const helper = fileURLToPath(new URL("./test-fixtures/claude-execution-probe.mjs", import.meta.url));
    await mkdir(join(root, "home"));
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["--import", createRequire(import.meta.url).resolve("tsx"), helper, root, executable],
      {
        cwd: root,
        env: {
          HOME: join(root, "home"),
          CLAUDE_CONFIG_DIR: join(root, "native"),
          PATH: [dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter),
          DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(root, "no-user-bus")}`,
          XDG_CONFIG_HOME: join(root, "home", ".config"),
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
          DISABLE_AUTOUPDATER: "1",
          DISABLE_TELEMETRY: "1",
          CWB_SYNTHETIC_PRIVATE: "isolated test marker",
          CWB_NATIVE_DAMAGED_IMAGE_PROBE: mode === "images" ? "1" : undefined,
          CWB_CLAUDE_BRANCH_PROBE: mode === "branches" ? "1" : undefined,
        },
        timeout: mode === "branches" ? 110000 : mode === "images" ? 25000 : 55000,
      },
    );
    if (stdout) process.stdout.write(stdout);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
