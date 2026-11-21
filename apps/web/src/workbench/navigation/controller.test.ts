import { expect, it, vi } from "vitest";
import { browserLeaveError, NavigationController } from "./controller";
import type { WorkbenchRoute } from "./routes";
function setup() {
  let current: WorkbenchRoute = { kind: "browser" };
  let panel = true;
  let resolve!: () => void, reject!: () => void;
  const leave = vi.fn(
    () =>
      new Promise<void>((yes, no) => {
        resolve = yes;
        reject = no;
        panel = false;
      }),
  );
  const error = vi.fn();
  const commit = vi.fn((route: WorkbenchRoute) => {
    current = route;
  });
  const controller = new NavigationController({
    current: () => current,
    hasPanel: () => panel,
    leave,
    commit,
    error,
    collapse: vi.fn(),
  });
  return { controller, leave, error, commit, resolve: () => resolve(), reject: () => reject(), current: () => current };
}
it("waits for confirmed browser leave", async () => {
  const s = setup();
  const pending = s.controller.navigate({ kind: "resources" });
  await Promise.resolve();
  expect(s.commit).not.toHaveBeenCalled();
  s.resolve();
  expect(await pending).toBe(true);
  expect(s.current().kind).toBe("resources");
});
it("keeps the original route and reports failure", async () => {
  const s = setup();
  const pending = s.controller.navigate({ kind: "resources" });
  await Promise.resolve();
  s.reject();
  expect(await pending).toBe(false);
  expect(s.current().kind).toBe("browser");
  expect(s.error).toHaveBeenCalledWith(browserLeaveError);
});
it("all competing targets share leave even after hasPanel becomes false; only latest commits", async () => {
  const s = setup();
  const first = s.controller.navigate({ kind: "resources" });
  await Promise.resolve();
  const second = s.controller.navigate({ kind: "knowledge" });
  expect(s.commit).not.toHaveBeenCalled();
  s.resolve();
  expect(await first).toBe(false);
  expect(await second).toBe(true);
  expect(s.leave).toHaveBeenCalledTimes(1);
  expect(s.commit).toHaveBeenCalledTimes(1);
  expect(s.current().kind).toBe("knowledge");
});
it("a stale asynchronous callback cannot initiate navigation", async () => {
  const s = setup();
  const live = s.controller.capture();
  const pending = s.controller.navigate({ kind: "resources" });
  await Promise.resolve();
  expect(live()).toBe(false);
  s.resolve();
  await pending;
});
it("returning to the current page cancels pending navigation without bypassing leave", async () => {
  const s = setup();
  const first = s.controller.navigate({ kind: "resources" });
  await Promise.resolve();
  const second = s.controller.navigate({ kind: "browser" });
  expect(s.commit).not.toHaveBeenCalled();
  s.reject();
  expect(await first).toBe(false);
  expect(await second).toBe(false);
  expect(s.current().kind).toBe("browser");
});
