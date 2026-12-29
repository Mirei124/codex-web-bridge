import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { CodexNativeHistory } from "@cwb/codex-runtime";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";

it("registers read-only native history without requiring an engine at startup", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-ns04-"));
  const store = new RuntimeStorage(join(root, "runtime.sqlite"));
  const service = new RuntimeService({ store, agentDataDirectory: join(root, "agents") });
  try {
    await expect(service.nativeHistory.list({ engine: "codex" })).rejects.toMatchObject({ statusCode: 503 });
    await expect(service.nativeHistory.list({ engine: "codex", limit: 0 })).rejects.toMatchObject({ statusCode: 400 });
    expect(service.nativeSessions.list()).toEqual([]);
    expect(store.conversations()).toEqual([]);
  } finally {
    await service.stopOwnedExecutions();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("reads and links scoped native Claude sessions using a separate process with isolated SDK environment", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cwb-ns04-history-")));
  const claude = join(root, "claude");
  const folder = join(claude, "projects", "fixture");
  const cwd = join(root, "workspace");
  const other = join(root, "other");
  const primary = randomUUID(),
    malformed = randomUUID(),
    missingCwd = randomUUID(),
    alias = randomUUID();
  try {
    await Promise.all([folder, cwd, other, join(root, "owned")].map((path) => mkdir(path, { recursive: true })));
    const makeHistory = async (filename: string, sessionId: string, actualCwd?: string, count = 1) => {
      const items: string[] = [];
      let parentUuid: string | null = null;
      const add = (type: "user" | "assistant", content: unknown) => {
        const uuid = randomUUID();
        const message = {
          role: type,
          content,
          ...(type === "assistant" ? { id: uuid, type: "message", model: "fixture" } : {}),
        };
        items.push(
          JSON.stringify({
            type,
            uuid,
            parentUuid,
            sessionId,
            ...(actualCwd ? { cwd: actualCwd } : {}),
            ...(typeof content === "string" && content === "same title 1"
              ? {}
              : { timestamp: "2026-12-29T00:00:00.000Z" }),
            version: "2.1.358",
            isSidechain: false,
            message,
          }),
        );
        parentUuid = uuid;
        return uuid;
      };
      for (let turn = 0; turn < count; turn++) {
        add(
          "user",
          count > 1 && turn === 0
            ? [{ type: "image", source: { type: "base64", media_type: "image/png", data: "hidden-image-blob" } }]
            : `same title ${turn}`,
        );
        if (turn === 1) {
          const tools = ["first", "second", "missing"];
          add(
            "assistant",
            tools.map((id) => ({
              type: "tool_use",
              id: "toolu_" + id,
              name: "Read",
              input: { path: "hidden-tool-argument" },
            })),
          );
          add("user", [
            { type: "tool_result", tool_use_id: "toolu_second", is_error: true, content: "hidden-tool-output" },
            { type: "tool_result", tool_use_id: "toolu_first", content: "hidden-tool-output" },
            { type: "tool_result", tool_use_id: "toolu_unrelated", is_error: true, content: "hidden-tool-output" },
          ]);
        }
        add("assistant", [{ type: "text", text: `response ${turn}${turn === 1 ? "x".repeat(65_000) : ""}` }]);
      }
      await writeFile(join(folder, `${filename}.jsonl`), items.join("\n") + "\n", { mode: 0o600 });
    };
    await makeHistory(primary, primary, cwd, 12);
    const second = randomUUID();
    await makeHistory(second, second, cwd);
    const sibling = randomUUID();
    await makeHistory(sibling, sibling, other);
    await makeHistory(malformed, randomUUID(), cwd);
    await makeHistory(missingCwd, missingCwd);
    // Keep the malformed transcript out of the keyword fixture without tampering with its identity.
    const badPath = join(folder, `${malformed}.jsonl`);
    await writeFile(badPath, (await readFile(badPath, "utf8")).replaceAll("same title", "different corrupt title"), {
      mode: 0o600,
    });
    const helper = fileURLToPath(new URL("./test-fixtures/history-probe.mjs", import.meta.url));
    await promisify(execFile)(
      process.execPath,
      [
        "--import",
        createRequire(import.meta.url).resolve("tsx"),
        helper,
        root,
        cwd,
        other,
        primary,
        malformed,
        missingCwd,
        alias,
      ],
      {
        cwd: root,
        env: { HOME: root, CLAUDE_CONFIG_DIR: claude, PATH: "/usr/bin:/bin" },
        timeout: 10_000,
      },
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.each(["rename", "settings", "compact"] as const)(
  "rejects changing index resolutions before Codex %s",
  async (action) => {
    const cwd = await realpath(await mkdtemp(join(tmpdir(), "cwb-ns18-index-race-")));
    const store = new RuntimeStorage(join(cwd, "runtime.sqlite"));
    const runtime = new RuntimeService({ store, agentDataDirectory: join(cwd, "owned") });
    const method = action === "rename" ? "manage" : action === "settings" ? "updateSettings" : "compact";
    const nativeWrite = vi
      .spyOn(CodexNativeHistory.prototype, method)
      .mockRejectedValue(Error("engine write attempted"));
    try {
      const source = { engine: "codex" as const, deviceId: runtime.nativeSessions.deviceId, environmentId: "fixture" };
      const nativeId = randomUUID();
      const pinned = "a".repeat(64);
      const other = "b".repeat(64);
      const proof = await runtime.nativeSessions.confirmDiscovered({
        ...source,
        cwd,
        nativeId,
        instanceId: runtime.instanceId,
        kind: "top-level",
        indexFingerprint: pinned,
      });
      const { associationId } = runtime.nativeSessions.associate({ requestId: "link", source, proof, projectId: null });
      const target = { source, associationId };
      const environment = vi.spyOn(runtime.nativeHistory, "executionEnvironment");
      const read = vi.spyOn(runtime.nativeHistory, "readAssociated");
      const resolveIndex = (indexFingerprint: string) => ({
        source,
        root: cwd,
        executable: "/fixture/codex",
        indexRoot: join(cwd, indexFingerprint),
        indexFingerprint,
        env: { HOME: cwd, CODEX_HOME: cwd, CODEX_SQLITE_HOME: join(cwd, indexFingerprint) },
      });
      const records = (indexFingerprint: string) => ({
        session: { nativeId, cwd, title: "fixture", firstPrompt: "", provider: "fixture", archived: false },
        turns: [],
        indexFingerprint,
      });
      const verify = async () => {};
      const perform = () => {
        if (action === "rename") return runtime.nativeHistory.manage(target, { type: "rename", title: "New" }, verify);
        if (action === "settings") return runtime.nativeHistory.updateCodexSettings(target, { effort: "low" }, verify);
        return runtime.nativeHistory.compactCodex(target, verify, new AbortController().signal);
      };

      environment.mockResolvedValue(resolveIndex(other));
      read.mockResolvedValue(records(pinned));
      await expect(perform()).rejects.toMatchObject({ statusCode: 409 });
      expect(read).not.toHaveBeenCalled();

      environment.mockResolvedValue(resolveIndex(pinned));
      read.mockResolvedValue(records(other));
      await expect(perform()).rejects.toMatchObject({ statusCode: 409 });
      expect(read).toHaveBeenCalledOnce();
      expect(environment).toHaveBeenCalledTimes(2);
      expect(nativeWrite).not.toHaveBeenCalled();
    } finally {
      nativeWrite.mockRestore();
      await runtime.stopOwnedExecutions();
      store.close();
      await rm(cwd, { recursive: true, force: true });
    }
  },
);
