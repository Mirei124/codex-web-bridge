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
      "browserOperation",
      "reconcileBrowser",
    ].map((key) => [key, vi.fn(async () => ({}))]),
  );
  const presenter = Object.fromEntries(
    ["transition", "select", "cancel", "hide", "layout", "navigate", "inspectNavigation", "metadata"].map((key) => [
      key,
      vi.fn(),
    ]),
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
  f.call("select-browser-panel", { panelNonce: "p", agentId: "a" });
  expect(f.presenter.select).toHaveBeenCalledWith("trusted-frame", { panelNonce: "p", agentId: "a" });
  await f.call("take-over-browser", { agentId: "a", id: "t", expectedLeaseId: "l", expectedRevision: 2 });
  expect(f.presenter.transition).toHaveBeenCalledWith("a");
  f.host.browserPage.mockRejectedValueOnce(Object.assign(Error("service closed"), { statusCode: 503 }));
  await expect(f.call("browser-page", "a")).rejects.toMatchObject({ statusCode: 503 });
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
  await f.call("browser-review-receipt", "r");
  expect(f.host.browserReviewReceipt).toHaveBeenCalledWith("r");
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
