import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { delimiter, dirname, join } from "node:path";
import { expect, it } from "vitest";
import { resolveCodexExecutable } from "@cwb/codex-runtime";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";

it("refuses unavailable native execution without creating an Agent, conversation or link", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-ns06-red-"));
  const store = new RuntimeStorage(join(root, "runtime.sqlite"));
  const runtime = new RuntimeService({ store, agentDataDirectory: join(root, "owned", "agents") });
  try {
    const input = { requestId: "native-start", cwd: root, projectId: null, input: "first" };
    const original = runtime.nativeCodex.start(input);
    expect(runtime.nativeCodex.start(input)).toBe(original);
    expect(() => runtime.nativeCodex.start({ ...input, input: "changed" })).toThrow();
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

it.skipIf(process.env.CWB_CODEX_NATIVE_SESSION_PROBE !== "1")(
  "starts and resumes an isolated real Codex with native history, writer lock and confirmed interrupt",
  () => runNativeCodexProbe(false),
  60000,
);
it.skipIf(process.platform !== "linux" || process.env.CWB_NATIVE_DAMAGED_IMAGE_PROBE !== "1")(
  "rejects damaged PNGs before sending through native Codex",
  () => runNativeCodexProbe(true),
  30000,
);

async function runNativeCodexProbe(damaged: boolean) {
  const root = await mkdtemp(join(tmpdir(), "cwb-ns06-native-"));
  try {
    const executable = await resolveCodexExecutable(process.env.CWB_NS01_CODEX);
    const helper = fileURLToPath(new URL("./test-fixtures/codex-execution-probe.mjs", import.meta.url));
    await mkdir(join(root, "home"));
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["--import", createRequire(import.meta.url).resolve("tsx"), helper, root, executable],
      {
        cwd: root,
        env: {
          HOME: join(root, "home"),
          CODEX_HOME: join(root, "native"),
          PATH: [dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter),
          CWB_SYNTHETIC_PRIVATE: "isolated test marker",
          CWB_NATIVE_DAMAGED_IMAGE_PROBE: damaged ? "1" : undefined,
        },
        timeout: damaged ? 25000 : 55000,
      },
    );
    if (stdout) process.stdout.write(stdout);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
