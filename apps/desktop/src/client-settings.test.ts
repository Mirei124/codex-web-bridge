import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { ClientSettings } from "./client-settings.js";

it("keeps the default close action and persists explicit quit without touching login items", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-client-settings-"));
  const path = join(root, "close");
  const info = { version: "test", electronVersion: "test", platform: "test", dataDirectory: root };
  const open = vi.fn(async () => "");
  try {
    const settings = new ClientSettings(path, info, open);
    expect(settings.read()).toEqual({ ...info, closeBehavior: "minimize" });
    await settings.update({ kind: "close-behavior", value: "quit" });
    expect(new ClientSettings(path, info, open).read().closeBehavior).toBe("quit");
    await expect(settings.update({ kind: "open-at-login", value: true })).rejects.toMatchObject({ statusCode: 409 });
    await expect(settings.update({ kind: "open-data-directory", value: "/arbitrary" })).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(open).not.toHaveBeenCalled();
    await settings.update({ kind: "open-data-directory" });
    expect(open).toHaveBeenCalledOnce();
    const login = { read: vi.fn(() => true), set: vi.fn() };
    const supported = new ClientSettings(path, info, open, login);
    expect(supported.read().openAtLogin).toBe(true);
    await supported.update({ kind: "open-at-login", value: false });
    expect(login.set).toHaveBeenCalledWith(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
