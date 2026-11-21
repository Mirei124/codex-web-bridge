import { afterEach, expect, it, vi } from "vitest";
import { NavigationController, browserLeaveError } from "./controller";
import { HashNavigationHistory } from "./history";
import { invalidRouteMessage, type WorkbenchRoute } from "./routes";
import { deferred } from "../test-bridge";
class BrowserHistory extends EventTarget {
  entries: { state: unknown; hash: string }[] = [{ state: null, hash: "" }];
  cursor = 0;
  get location() {
    return { hash: this.entries[this.cursor].hash };
  }
  history: Window["history"];
  constructor() {
    super();
    const owner = this;
    this.history = {
      get state() {
        return owner.entries[owner.cursor].state;
      },
      pushState: (state: unknown, _title: string, url?: string | URL | null) => {
        this.entries.splice(++this.cursor, Infinity, { state, hash: String(url) });
      },
      replaceState: (state: unknown, _title: string, url?: string | URL | null) => {
        this.entries[this.cursor] = { state, hash: url == null ? this.location.hash : String(url) };
      },
      go: (delta: number) => {
        const cursor = this.cursor + delta;
        queueMicrotask(() => {
          this.cursor = cursor;
          this.dispatchEvent(new Event("popstate"));
          this.dispatchEvent(new Event("hashchange"));
        });
      },
    } as Window["history"];
  }
}
const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});
function setup(resolve: (route: WorkbenchRoute) => Promise<WorkbenchRoute | undefined> = async (route) => route) {
  const browser = new BrowserHistory();
  let route: WorkbenchRoute = { kind: "welcome" };
  let panel = false;
  const error = vi.fn();
  const leave = vi.fn(async () => {});
  const commit = (target: WorkbenchRoute) => {
    route = target;
  };
  const controller = new NavigationController({
    current: () => route,
    hasPanel: () => panel,
    leave,
    commit,
    error,
    collapse: vi.fn(),
  });
  const history = new HashNavigationHistory({
    window: browser as unknown as Window,
    controller,
    current: () => route,
    commit,
    resolve,
    error,
  });
  disposers.push(() => history.dispose());
  return {
    browser,
    history,
    error,
    leave,
    route: () => route,
    panel: () => {
      panel = true;
    },
  };
}
it("preserves back/forward entries and cursor after rejected leave, then retries the same Back", async () => {
  const s = setup();
  await s.history.restoreInitial();
  s.history.navigate({ kind: "resources" });
  s.history.navigate({ kind: "browser" });
  s.panel();
  const original = s.browser.entries.map((entry) => entry.hash);
  let reject!: (error: Error) => void;
  const ack = {
    promise: new Promise<void>((_resolve, no) => {
      reject = no;
    }),
  };
  s.leave.mockReturnValueOnce(ack.promise);
  s.browser.history.go(-1);
  await vi.waitFor(() => expect(s.leave).toHaveBeenCalledTimes(1));
  expect(s.browser.cursor).toBe(2);
  expect(s.browser.location.hash).toBe("#/browser");
  expect(s.route().kind).toBe("browser");
  reject(Error("hide failed"));
  await vi.waitFor(() => expect(s.error).toHaveBeenCalledWith(browserLeaveError));
  expect(s.browser.entries.map((entry) => entry.hash)).toEqual(original);
  expect(s.browser.cursor).toBe(2);
  s.browser.history.go(-1);
  await vi.waitFor(() => expect(s.route().kind).toBe("resources"));
  expect(s.browser.cursor).toBe(1);
  s.browser.history.go(1);
  await vi.waitFor(() => expect(s.route().kind).toBe("browser"));
  expect(s.browser.cursor).toBe(2);
  expect(s.browser.entries.map((entry) => entry.hash)).toEqual(original);
});
it("a late initial resolution cannot overwrite user navigation", async () => {
  const pending = deferred<WorkbenchRoute | undefined>();
  const s = setup(() => pending.promise);
  const restoring = s.history.restoreInitial();
  s.history.navigate({ kind: "knowledge" });
  pending.resolve({ kind: "conversation", conversationId: "old" });
  await restoring;
  expect(s.route().kind).toBe("knowledge");
  expect(s.browser.location.hash).toBe("#/knowledge");
});
it("a newer menu target wins over Back waiting for browser leave", async () => {
  const s = setup();
  await s.history.restoreInitial();
  s.history.navigate({ kind: "resources" });
  s.history.navigate({ kind: "browser" });
  s.panel();
  const ack = deferred<void>();
  s.leave.mockReturnValueOnce(ack.promise);
  s.browser.history.go(-1);
  await vi.waitFor(() => expect(s.leave).toHaveBeenCalledTimes(1));
  s.history.navigate({ kind: "knowledge" });
  expect(s.route().kind).toBe("browser");
  ack.resolve();
  await vi.waitFor(() => expect(s.route().kind).toBe("knowledge"));
  expect(s.browser.location.hash).toBe("#/knowledge");
  expect(s.leave).toHaveBeenCalledTimes(1);
});
it("only proven missing entities fall back; read failures preserve the initial URL", async () => {
  const s = setup(async () => {
    throw Error("offline");
  });
  await s.history.restoreInitial();
  expect(s.browser.location.hash).toBe("");
  expect(s.error).toHaveBeenCalledWith("暂时无法读取链接目标，请检查连接后重试。");
  const missing = setup(async () => undefined);
  await missing.history.restoreInitial();
  expect(missing.browser.location.hash).toBe("#/welcome");
  expect(missing.error).toHaveBeenCalledWith(invalidRouteMessage);
});
