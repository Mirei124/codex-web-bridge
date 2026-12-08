import { expect, it, vi } from "vitest";
import { registerBrowserHandlers } from "./handlers.js";
function fixture() {
  const handlers = new Map<string, (value: unknown, frame: string) => unknown>();
  const host = Object.fromEntries(
    [
      "browserReview",
      "confirmBrowserReview",
      "browserReviewReceipt",
      "browserPages",
      "browserPage",
      "takeOverBrowser",
      "finishBrowser",
      "controlBrowserHumanSession",
      "browserOperation",
      "reconcileBrowser",
    ].map((key) => [key, vi.fn(async () => ({}))]),
  );
  host.state = vi.fn(() => ({ status: "ready", browserControl: "native" }));
  const presenter = Object.fromEntries(
    [
      "readChrome",
      "configureChrome",
      "transition",
      "select",
      "cancel",
      "hide",
      "layout",
      "navigate",
      "inspectNavigation",
      "metadata",
      "returnPosition",
    ].map((key) => [key, vi.fn()]),
  );
  registerBrowserHandlers((key, fn) => handlers.set(key, fn), host as any, presenter as any);
  return {
    host,
    presenter,
    call: (key: string, value?: unknown) => handlers.get("workbench:" + key)!(value, "trusted-frame"),
  };
}
it("rejects extra fields and invalid revisions as 400 before any lifecycle or service dispatch", () => {
  const f = fixture();
  const base = { agentId: "a", id: "takeover", expectedRevision: 2, expectedLeaseId: "lease" };
  for (const value of [
    { ...base, owner: {} },
    { ...base, expectedRevision: NaN },
    { ...base, expectedRevision: Infinity },
    { ...base, expectedRevision: -1 },
    { ...base, agentId: "../a" },
  ]) {
    expect(() => f.call("take-over-browser", value)).toThrow(expect.objectContaining({ statusCode: 400 }));
  }
  expect(f.presenter.transition).not.toHaveBeenCalled();
  expect(f.host.takeOverBrowser).not.toHaveBeenCalled();
  expect(() =>
    f.call("finish-browser", { agentId: "a", takeoverId: "t", requestId: "r", expectedRevision: 0 }),
  ).toThrow(expect.objectContaining({ statusCode: 400 }));
});
it("rejects nested geometry/command extras and exposes only fixed local methods", async () => {
  const f = fixture(),
    layout = {
      panelNonce: "p",
      ticket: "ticket",
      sequence: 1,
      chromeGeneration: 1,
      viewport: { width: 1000, height: 800 },
      rect: { x: 250, y: 224, width: 700, height: 500 },
    };
  for (const rect of [
    { ...layout.rect, cdp: "raw" },
    { ...layout.rect, x: Infinity },
  ])
    expect(() => f.call("layout-browser-panel", { ...layout, rect })).toThrow(
      expect.objectContaining({ statusCode: 400 }),
    );
  expect(f.presenter.layout).not.toHaveBeenCalled();
  expect(() =>
    f.call("navigate-browser-panel", {
      panelNonce: "p",
      ticket: "ticket",
      id: "n",
      expectedTakeoverId: "t",
      expectedRevision: 2,
      navigation: { kind: "reload", raw: "danger" },
    }),
  ).toThrow(expect.objectContaining({ statusCode: 400 }));
  f.call("select-browser-panel", { panelNonce: "p", agentId: "a", chromeGeneration: 1 });
  expect(f.presenter.select).toHaveBeenCalledWith("trusted-frame", {
    panelNonce: "p",
    agentId: "a",
    chromeGeneration: 1,
  });
  await f.call("take-over-browser", { agentId: "a", id: "t", expectedLeaseId: "l", expectedRevision: 2 });
  expect(f.presenter.transition).toHaveBeenCalledWith("a");
});

it("binds manual review to a fixed Agent, original request and exact fingerprint before transition", async () => {
  const f = fixture(),
    input = { agentId: "a", requestId: "r", fingerprint: "a".repeat(64) };
  for (const invalid of [
    { ...input, owner: "foreign" },
    { ...input, fingerprint: "bad" },
    { ...input, requestId: "../r" },
  ])
    expect(() => f.call("confirm-browser-review", invalid)).toThrow(expect.objectContaining({ statusCode: 400 }));
  expect(f.presenter.transition).not.toHaveBeenCalled();
  expect(f.host.confirmBrowserReview).not.toHaveBeenCalled();
  await f.call("confirm-browser-review", input);
  expect(f.host.confirmBrowserReview).toHaveBeenCalledWith(input);
});

it("rejects every browser channel before dispatch when no execution-device presenter is installed", () => {
  const handlers = new Map<string, (value: unknown, frame: string) => unknown>();
  const host = new Proxy(
    {},
    {
      get: () => {
        throw Error("browser service must not be touched");
      },
    },
  );
  registerBrowserHandlers((channel, action) => handlers.set(channel, action), host as any);
  expect(handlers.size).toBeGreaterThan(10);
  for (const action of handlers.values())
    expect(() => action({}, "frame")).toThrow(expect.objectContaining({ statusCode: 409 }));
});

it("fences native view, metadata and manual calls when the same presenter's provider loses authority", () => {
  const f = fixture();
  f.host.state.mockReturnValue({ status: "ready", browserControl: "readonly" });
  for (const key of [
    "browser-page-metadata",
    "take-over-browser",
    "confirm-browser-review",
    "select-browser-panel",
    "layout-browser-panel",
    "navigate-browser-panel",
  ])
    expect(() => f.call(key, {})).toThrow(expect.objectContaining({ statusCode: 409 }));
  expect(f.presenter.metadata).not.toHaveBeenCalled();
  expect(f.presenter.select).not.toHaveBeenCalled();
  expect(f.host.takeOverBrowser).not.toHaveBeenCalled();
});

it("allows only frame-bound native teardown after authority loss so old presentation can finish hiding", () => {
  const f = fixture();
  f.host.state.mockReturnValue({ status: "ready", browserControl: "readonly" });
  f.call("cancel-browser-panel", "original-nonce");
  expect(f.presenter.cancel).toHaveBeenCalledWith("trusted-frame", "original-nonce");
  f.call("hide-browser-panel", { ticket: "old-ticket", panelNonce: "original-nonce" });
  expect(f.presenter.hide).toHaveBeenCalledWith("trusted-frame", {
    ticket: "old-ticket",
    panelNonce: "original-nonce",
  });
});
it("uses the current presenter and rejects a late result from its retired object", async () => {
  const handlers = new Map<string, (value: unknown, frame: string) => unknown>();
  let resolve!: (value: unknown) => void;
  const old = { metadata: vi.fn(() => new Promise((done) => (resolve = done))) },
    fresh = { metadata: vi.fn(async () => ({ current: true })) };
  let presenter = old as any;
  const host = { state: () => ({ status: "ready", browserControl: "native", instanceId: "runtime" }) };
  registerBrowserHandlers(
    (key, action) => handlers.set(key, action),
    host as any,
    () => presenter,
  );
  const pending = handlers.get("workbench:browser-page-metadata")!("agent", "frame") as Promise<unknown>;
  presenter = fresh;
  resolve({ retired: true });
  const error = await pending.catch((error) => error);
  expect(error).toBeInstanceOf(Error);
  expect(error.statusCode).toBeUndefined();
  expect(await handlers.get("workbench:browser-page-metadata")!("agent", "frame")).toEqual({ current: true });
});

it("validates human tab command fields before the trusted presenter sees them", async () => {
  const f = fixture();
  const input = {
    panelNonce: "panel",
    ticket: "ticket",
    id: "request",
    expectedTakeoverId: "takeover",
    expectedRevision: 2,
  };
  for (const navigation of [
    { kind: "tabs_select", tabId: "../foreign" },
    { kind: "tabs_close" },
    { kind: "tabs_create", url: "file:///secret" },
    { kind: "tabs_select", tabId: "tab", agentId: "other" },
  ]) {
    expect(() => f.call("navigate-browser-panel", { ...input, navigation })).toThrow(
      expect.objectContaining({ statusCode: 400 }),
    );
  }
  expect(f.presenter.navigate).not.toHaveBeenCalled();
  for (const navigation of [
    { kind: "tabs_create" },
    { kind: "tabs_select", tabId: "tab" },
    { kind: "tabs_close", tabId: "tab" },
  ]) {
    await f.call("navigate-browser-panel", { ...input, navigation });
    expect(f.presenter.navigate).toHaveBeenLastCalledWith("trusted-frame", { ...input, navigation });
  }
});

it("strictly validates independent manual identities and accepts revision zero only for manual controls", async () => {
  const f = fixture(),
    input = { action: "open", agentId: "a", sessionId: "manual", expectedRevision: 0 };
  expect(() => f.call("control-browser-human-session", { ...input, owner: {} })).toThrow();
  expect(() => f.call("control-browser-human-session", { ...input, action: "close" })).toThrow();
  await f.call("control-browser-human-session", input);
  expect(f.host.controlBrowserHumanSession).toHaveBeenCalledWith(input);
});
it("keeps chrome APIs native-only and rejects malformed/extra read or configure fields", async () => {
  const f = fixture();
  expect(() => f.call("read-browser-chrome-layout", {})).toThrow(expect.objectContaining({ statusCode: 400 }));
  expect(() =>
    f.call("configure-browser-chrome", {
      requestId: "r",
      sidebarVisible: true,
      expectedGeneration: 1,
      preferences: {},
      foreign: true,
    }),
  ).toThrow(expect.objectContaining({ statusCode: 400 }));
  await f.call("read-browser-chrome-layout");
  expect(f.presenter.readChrome).toHaveBeenCalledWith("trusted-frame");
  f.host.state.mockReturnValue({ status: "ready", browserControl: "readonly" });
  expect(() => f.call("read-browser-chrome-layout")).toThrow(expect.objectContaining({ statusCode: 409 }));
});
it("validates every chrome field before dispatch to the main layout controller", () => {
  const f = fixture(),
    base = {
      requestId: "request",
      sidebarVisible: true,
      expectedGeneration: 1,
      preferences: { railWidth: 50, sidebarWidth: 260, sidebarCollapsed: false },
    };
  for (const input of [
    { ...base, sidebarVisible: true, expectedGeneration: Infinity },
    { ...base, sidebarVisible: true, expectedGeneration: 1.5 },
    { ...base, requestId: "../other" },
    { ...base, sidebarVisible: "false" },
    { ...base, sidebarVisible: undefined },
    { ...base, preferences: { ...base.preferences, rect: {} } },
    { ...base, preferences: { ...base.preferences, railWidth: NaN } },
    { ...base, preferences: { ...base.preferences, railWidth: 1.5 } },
    { ...base, preferences: { ...base.preferences, sidebarCollapsed: 0 } },
  ])
    expect(() => f.call("configure-browser-chrome", input)).toThrow(expect.objectContaining({ statusCode: 400 }));
  expect(f.presenter.configureChrome).not.toHaveBeenCalled();
});

it("captures the local active position and forbids renderer-supplied positions", async () => {
  const f = fixture();
  const input = { agentId: "a", takeoverId: "t", requestId: "return", expectedRevision: 2 };
  f.presenter.returnPosition.mockReturnValue("https://example.test/orders");
  expect(() => f.call("finish-browser", { ...input, details: { position: "https://untrusted.test/" } })).toThrow();
  await f.call("finish-browser", { ...input, details: { note: "checked" } });
  expect(f.host.finishBrowser).toHaveBeenCalledExactlyOnceWith({
    ...input,
    details: { note: "checked", position: "https://example.test/orders" },
  });
});
