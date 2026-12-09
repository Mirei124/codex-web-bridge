import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { PrimarySession, readPrimarySelection, savePrimarySelection } from "./primary-session.js";
import { RuntimeSession } from "./runtime-session.js";
import type { RuntimeHost } from "./runtime-host.js";

const target = { kind: "attached" as const, connection: "/test/private/a.json" };
function host(id: string) {
  let ready = false;
  const fixture = Object.assign(new EventEmitter(), {
    state: () => ({ status: ready ? "ready" : "starting", instanceId: id }),
    start: vi.fn(async () => {
      ready = true;
    }),
    stop: vi.fn(async () => {
      ready = false;
    }),
    snapshot: vi.fn(async () => ({ source: id })),
  });
  return fixture;
}
const provide = (runtime: ReturnType<typeof host>) => async () => ({
  host: runtime as unknown as RuntimeHost,
  invalidatePresentation() {},
  async closePresentation() {},
});
function setup() {
  const owned = host("owned"),
    attached = host("attached");
  const confirmSwitch = vi.fn(async () => true),
    clearRenderer = vi.fn(async () => {}),
    save = vi.fn(async () => {});
  const activatePresentation = vi.fn(async () => {}),
    deactivatePresentation = vi.fn(async () => {});
  const render = vi.fn(async () => {});
  const session = new PrimarySession({
    owned: new RuntimeSession("owned", provide(owned)),
    selection: { kind: "owned" },
    createAttached: () => new RuntimeSession("attached", provide(attached)),
    confirmSwitch,
    activatePresentation,
    deactivatePresentation,
    clearRenderer,
    save,
    render,
  });
  return {
    session,
    owned,
    attached,
    confirmSwitch,
    activatePresentation,
    deactivatePresentation,
    clearRenderer,
    save,
    render,
  };
}

it("keeps the owned process, rejects late replies from the old source, and closes all managed resources only at exit", async () => {
  const f = setup();
  await f.session.start();
  let complete!: (value: { source: string }) => void;
  f.owned.snapshot.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const pending = f.session.facade.snapshot();
  await f.session.switch(target);
  complete({ source: "issued-on-owned" });
  await expect(pending).rejects.toThrow("原主 Server");
  expect(f.owned.stop).not.toHaveBeenCalled();
  expect(f.clearRenderer).toHaveBeenCalledTimes(1);
  expect(f.save).toHaveBeenCalledWith(target);
  expect(await f.session.facade.snapshot()).toEqual({ source: "attached" });
  await f.session.switch({ kind: "owned" });
  expect(f.owned.start).toHaveBeenCalledTimes(1);
  expect(f.owned.stop).not.toHaveBeenCalled();
  expect(f.attached.stop).toHaveBeenCalledTimes(1);
  expect(await f.session.facade.snapshot()).toEqual({ source: "owned" });
  await f.session.stop();
  expect(f.owned.stop).toHaveBeenCalledTimes(1);
});

it("retains the old renderer on return and on unconfirmed browser shutdown", async () => {
  const f = setup();
  await f.session.start();
  f.confirmSwitch.mockResolvedValueOnce(false);
  await f.session.switch(target);
  expect(f.deactivatePresentation).not.toHaveBeenCalled();
  expect(f.clearRenderer).not.toHaveBeenCalled();
  f.deactivatePresentation.mockRejectedValueOnce(Error("解绑未确认"));
  await expect(f.session.switch(target)).rejects.toThrow("解绑未确认");
  expect(f.save).not.toHaveBeenCalled();
  expect(f.clearRenderer).not.toHaveBeenCalled();
  expect(await f.session.facade.snapshot()).toEqual({ source: "owned" });
});

it("keeps a failed explicit selection in the recovery view and retries the selected service", async () => {
  const f = setup();
  await f.session.start();
  f.attached.start.mockRejectedValueOnce(Error("unavailable"));
  await f.session.switch(target);
  expect(f.session.state()).toMatchObject({ status: "failed", ownership: "attached" });
  expect(f.render).toHaveBeenLastCalledWith(true);
  expect(f.owned.stop).not.toHaveBeenCalled();
  await f.session.switch(f.session.selection, true);
  expect(f.session.state()).toMatchObject({ status: "ready", ownership: "attached" });
  expect(f.render).toHaveBeenLastCalledWith(false);
});

it("keeps the attached connection and restores its browser when persisting another selection fails", async () => {
  const f = setup();
  await f.session.start();
  await f.session.switch(target);
  f.save.mockRejectedValueOnce(Error("无法保存"));
  await expect(f.session.switch({ kind: "owned" })).rejects.toThrow("无法保存");
  expect(f.session.selection).toEqual(target);
  expect(f.attached.stop).not.toHaveBeenCalled();
  expect(f.activatePresentation).toHaveBeenLastCalledWith(f.attached, target);
  expect(f.clearRenderer).toHaveBeenCalledTimes(1);
});

it("remembers paths only, on a private atomic record", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cwb-primary-test-"));
  try {
    const path = join(directory, "selection");
    expect(readPrimarySelection(path)).toEqual({ kind: "owned" });
    await savePrimarySelection(path, { ...target, browser: "/test/private/browser.json" });
    expect(readPrimarySelection(path)).toMatchObject(target);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await readFile(path, "utf8")).not.toContain("token");
    await savePrimarySelection(path, { kind: "owned" });
    expect(readPrimarySelection(path)).toEqual({ kind: "owned" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
