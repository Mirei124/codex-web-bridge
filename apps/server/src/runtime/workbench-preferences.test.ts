import { mkdtempSync, rmSync, symlinkSync, mkdirSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { WorkbenchSettings, nativeConfigurationDefaults } from "./workbench-preferences.js";
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "cwb-preferences-"));
  roots.push(root);
  const store = new RuntimeStorage(join(root, "runtime.sqlite"));
  const settings = new WorkbenchSettings(
    store,
    root,
    (id) =>
      id === "available" ? { id, engine: "codex" } : id === "unavailable" ? { id, engine: "claude" } : undefined,
    (engine) => engine === "codex",
  );
  return { root, store, settings };
}
test("application workspace and CAS defaults persist across restart, isolated per device", () => {
  const a = fixture(),
    b = fixture();
  try {
    const initial = a.settings.read();
    expect(initial.defaultCwd).toBe(join(a.root, "workspace"));
    const saved = a.settings.update({
      defaultCwd: initial.defaultCwd,
      expectedRevision: 0,
      defaultAgentId: "available",
      onboardingHandled: true,
    });
    expect(saved.revision).toBe(1);
    expect(() =>
      a.settings.update({
        defaultCwd: initial.defaultCwd,
        defaultAgentId: null,
        onboardingHandled: false,
        expectedRevision: 0,
      }),
    ).toThrow(/已更新/);
    expect(() =>
      a.settings.update({
        defaultCwd: saved.defaultCwd,
        onboardingHandled: true,
        expectedRevision: 1,
        defaultAgentId: "unavailable",
      }),
    ).toThrow(/不可用/);
    expect(() =>
      a.settings.update({
        defaultCwd: saved.defaultCwd,
        onboardingHandled: true,
        expectedRevision: 1,
        defaultAgentId: "missing",
      }),
    ).toThrow(/不存在/);
    expect(b.settings.read().defaultAgentId).toBeNull();
    a.store.close();
    const reopened = new RuntimeStorage(join(a.root, "runtime.sqlite"));
    try {
      expect(reopened.workbenchPreferences()).toEqual(saved);
    } finally {
      reopened.close();
    }
  } finally {
    b.store.close();
  }
});
test("existing workspace symlink is rejected without touching target", () => {
  const f = fixture();
  const target = join(f.root, "target");
  mkdirSync(target);
  symlinkSync(target, join(f.root, "workspace"));
  try {
    expect(() => f.settings.read()).toThrow(/默认工作目录/);
    expect(f.store.workbenchPreferences()).toBeUndefined();
  } finally {
    f.store.close();
  }
});
test("native defaults derive from execution user home, not browser paths", () => {
  expect(nativeConfigurationDefaults()).toEqual({
    codexConfig: join(homedir(), ".codex/config.toml"),
    codexAuth: join(homedir(), ".codex/auth.json"),
    claudeConfig: join(homedir(), ".claude/settings.json"),
  });
});
test("HTTP preferences reject unknown fields before AJV, preserve CAS, and cannot initialize while closing", async () => {
  const { RuntimeService } = await import("./service.js");
  const { buildRuntimeApi } = await import("./api.js");
  const root = mkdtempSync(join(tmpdir(), "cwb-preferences-api-"));
  roots.push(root);
  const store = new RuntimeStorage(join(root, "runtime.sqlite"));
  const service = new RuntimeService({ store, agentDataDirectory: join(root, "agents") });
  const app = buildRuntimeApi({ service, token: "preferences-private-token-at-least-32" });
  const headers = { authorization: "Bearer preferences-private-token-at-least-32" };
  try {
    const result = await app.inject({ url: "/workbench-preferences", headers });
    expect(result.statusCode).toBe(200);
    const initial = result.json().preferences;
    const body = { expectedRevision: 0, defaultCwd: initial.defaultCwd, defaultAgentId: null, onboardingHandled: true };
    expect(
      (
        await app.inject({
          url: "/workbench-preferences",
          method: "POST",
          headers,
          payload: { ...body, unexpected: true },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ url: "/workbench-preferences", method: "GET", headers, payload: { unexpected: true } }))
        .statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ url: "/workbench-preferences", method: "POST", headers, payload: body })).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ url: "/workbench-preferences", method: "POST", headers, payload: body })).statusCode,
    ).toBe(409);
    await service.stopOwnedExecutions();
    expect(() => service.saveWorkbenchPreferences({ ...body, expectedRevision: 1 })).toThrow();
  } finally {
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
  }
});
