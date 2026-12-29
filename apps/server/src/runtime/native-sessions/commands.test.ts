import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";

async function setup(engine: "codex" | "claude" = "codex") {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cwb-ns10-")));
  const store = new RuntimeStorage(join(root, "runtime.sqlite"));
  const runtime = new RuntimeService({ store, agentDataDirectory: join(root, "managed") });
  const source = { engine, deviceId: runtime.nativeSessions.deviceId, environmentId: "a".repeat(64) };
  const nativeId = "fixture";
  const records = {
    session: { nativeId, cwd: root, archived: false, title: "Fixture", firstPrompt: "question" },
    turns: [],
  };
  const proof = await runtime.nativeSessions.confirmDiscovered({
    ...source,
    nativeId,
    cwd: root,
    instanceId: runtime.instanceId,
    kind: "top-level",
  });
  const { associationId } = runtime.nativeSessions.associate(
    { source, requestId: "link", projectId: null, proof },
    { defaults: { model: "fixture-model" }, endpointFingerprint: "a" },
  );
  const target = { source, associationId, revision: 0, requestId: "command" };
  const history = vi.spyOn(runtime.nativeHistory, "readAssociated").mockResolvedValue(records);
  const configuration = vi
    .spyOn(runtime.nativeHistory, "readDefaults")
    .mockResolvedValue({ model: "fixture-model", endpointFingerprint: "a" });
  return {
    root,
    store,
    runtime,
    target,
    history,
    configuration,
    async close() {
      await runtime.stopOwnedExecutions();
      store.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

it("describes and reads only known state without starting an engine or admitting control text", async () => {
  const fixture = await setup("claude");
  try {
    const { runtime, target, history, configuration } = fixture;
    expect(runtime.nativeCommands.describe(target).commands).toContainEqual({ name: "compact", via: "cli" });
    expect(await runtime.nativeCommands.execute({ ...target, command: { type: "status" } })).toMatchObject({
      state: "status",
      execution: { queued: 0, pending: 0 },
    });
    expect(await runtime.nativeCommands.execute({ ...target, command: { type: "mcp" } })).toMatchObject({
      state: "cli",
    });
    expect(await runtime.nativeCommands.execute({ ...target, command: { type: "compact" } })).toMatchObject({
      state: "cli",
    });
    for (const command of ["/permission plan", "/status", "/compact", "/model", "/refresh\nraw"])
      expect(() => runtime.nativeExecution.enqueue({ ...target, input: command })).toThrow(/命令入口/);
    expect(history).not.toHaveBeenCalled();
    expect(configuration).not.toHaveBeenCalled();
  } finally {
    await fixture.close();
  }
});

it("keeps source confirmations scoped, fresh and independent of history queue confirmation", async () => {
  const fixture = await setup();
  try {
    const { runtime, target, configuration, store } = fixture;
    configuration.mockResolvedValue({ model: "at-b", endpointFingerprint: "b" });
    const result = await runtime.nativeCommands.execute({ ...target, command: { type: "refresh" } });
    expect(result).toEqual({ state: "confirm-source", confirmation: expect.any(String), defaults: { model: "at-b" } });
    expect(store.nativeSessions.preferences(target.associationId)?.endpointFingerprint).toBe("a");
    if (result.state !== "confirm-source") throw Error("Missing source confirmation");
    configuration.mockResolvedValue({ model: "at-c", endpointFingerprint: "c" });
    await expect(
      runtime.nativeCommands.execute({
        ...target,
        command: { type: "refresh", confirmation: result.confirmation },
      }),
    ).rejects.toThrow(/确认前已改变/);
    expect(store.nativeSessions.preferences(target.associationId)?.endpointFingerprint).toBe("a");
    const latest = await runtime.nativeCommands.execute({ ...target, command: { type: "refresh" } });
    if (latest.state !== "confirm-source") throw Error("Missing new confirmation");
    expect(
      await runtime.nativeCommands.execute({
        ...target,
        command: { type: "refresh", confirmation: latest.confirmation },
      }),
    ).toMatchObject({ state: "refreshed", settings: { defaults: { model: "at-c" } } });
    expect(store.nativeSessions.preferences(target.associationId)?.endpointFingerprint).toBe("c");
  } finally {
    await fixture.close();
  }
});

it("rechecks source before compacting and never repeats an unconfirmed compact request", async () => {
  const fixture = await setup();
  try {
    const { runtime, target, configuration } = fixture;
    const native = vi.spyOn(runtime.nativeHistory, "compactCodex").mockImplementation(async (_target, verify) => {
      await verify();
      return { state: "unknown", nativeTurnId: "original-turn" };
    });
    const command = { type: "compact" as const };
    configuration.mockResolvedValue({ model: "new", endpointFingerprint: "b" });
    await expect(runtime.nativeCommands.execute({ ...target, command })).rejects.toThrow(/来源已改变/);
    expect(native).not.toHaveBeenCalled();
    // The configured address can change during app-server startup as well.
    configuration.mockResolvedValueOnce({ model: "fixture", endpointFingerprint: "a" });
    await expect(runtime.nativeCommands.execute({ ...target, command })).rejects.toThrow(/来源已改变/);
    expect(native).toHaveBeenCalledTimes(1);
    configuration.mockResolvedValue({ model: "fixture", endpointFingerprint: "a" });
    const receipt = await runtime.nativeCommands.execute({ ...target, command });
    expect(receipt).toEqual({ state: "unknown", nativeTurnId: "original-turn" });
    expect(await runtime.nativeCommands.execute({ ...target, command })).toEqual(receipt);
    expect(native).toHaveBeenCalledTimes(2);
    expect(runtime.nativeExecution.commandStatus(target).pause).toBe("unknown");
  } finally {
    await fixture.close();
  }
});

it("validates a next-send choice and keeps a live permission request on the checked association", async () => {
  const fixture = await setup("claude");
  try {
    const { runtime, target } = fixture;
    const set = vi.spyOn(runtime.nativeExecution, "setClaudePermission").mockResolvedValue({ state: "unconfirmed" });
    const bypass = { type: "permission", choice: { kind: "claude", mode: "bypassPermissions" } } as const;
    expect(await runtime.nativeCommands.execute({ ...target, command: bypass })).toEqual({
      state: "confirm-dangerous",
    });
    expect(set).not.toHaveBeenCalled();
    expect(
      await runtime.nativeCommands.execute({
        ...target,
        command: {
          type: "permission",
          choice: { kind: "claude", mode: "plan" },
        },
      }),
    ).toMatchObject({ state: "prepare-next", permissionMode: "plan" });
    await expect(
      runtime.nativeCommands.execute({
        ...target,
        command: {
          type: "model",
          choice: { model: "example", effort: "minimal" },
        },
      }),
    ).rejects.toThrow(/推理档位无效/);
    const active = { requestId: "turn", nativeTurnId: "native-turn", associationId: "elsewhere" };
    await runtime.nativeCommands.execute({ ...target, command: bypass, active, confirmDangerous: true });
    expect(set).toHaveBeenCalledWith({
      associationId: target.associationId,
      source: target.source,
      requestId: "turn",
      nativeTurnId: "native-turn",
      mode: "bypassPermissions",
      confirmDangerous: true,
    });
  } finally {
    await fixture.close();
  }
});
