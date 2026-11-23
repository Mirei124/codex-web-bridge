import { expect, it, vi } from "vitest";
import { BrowserChromeLayout } from "./chrome-layout.js";
import { defaultBrowserChrome } from "@cwb/desktop-contracts";
it("CAS commits only after hiding, owns monotonic generations and rejects stale writes", () => {
  const hide = vi.fn(),
    layout = new BrowserChromeLayout(() => ({ width: 1280, height: 800, zoom: 1 }), hide);
  const first = layout.read();
  expect(hide).not.toHaveBeenCalled();
  const accepted = layout.configure({
    requestId: "original",
    sidebarVisible: true,
    expectedGeneration: first.generation,
    preferences: { ...defaultBrowserChrome, railWidth: 180 },
  });
  expect(accepted.requestId).toBe("original");
  expect(accepted.layout.generation).toBeGreaterThan(first.generation);
  expect(hide).toHaveBeenCalledOnce();
  expect(() =>
    layout.configure({
      requestId: "stale",
      sidebarVisible: true,
      expectedGeneration: first.generation,
      preferences: defaultBrowserChrome,
    }),
  ).toThrow();
  expect(layout.read()).toEqual(accepted.layout);
});
it("viewport/zoom changes fence in-flight CAS, repeated reads stay stable and failed hide cannot commit", () => {
  let viewport = { width: 1280, height: 800, zoom: 1 };
  const hide = vi.fn(),
    layout = new BrowserChromeLayout(() => viewport, hide),
    old = layout.read();
  viewport = { width: 900, height: 600, zoom: 1.25 };
  const resized = layout.read();
  expect(resized.generation).toBeGreaterThan(old.generation);
  expect(hide).toHaveBeenCalledOnce();
  expect(layout.read()).toEqual(resized);
  expect(hide).toHaveBeenCalledOnce();
  expect(() =>
    layout.configure({
      requestId: "late",
      sidebarVisible: true,
      expectedGeneration: old.generation,
      preferences: defaultBrowserChrome,
    }),
  ).toThrow();
  hide.mockImplementation(() => {
    throw Error("not hidden");
  });
  expect(() =>
    layout.configure({
      requestId: "failure",
      sidebarVisible: true,
      expectedGeneration: resized.generation,
      preferences: { ...defaultBrowserChrome, railWidth: 200 },
    }),
  ).toThrow("not hidden");
  expect(layout.read()).toEqual(resized);
});
it("keeps sidebar preferences while a function mode removes the native sidebar boundary", () => {
  const layout = new BrowserChromeLayout(
    () => ({ width: 1280, height: 800, zoom: 1 }),
    () => {},
  );
  const first = layout.read();
  const hidden = layout.configure({
    requestId: "function",
    expectedGeneration: first.generation,
    preferences: { ...defaultBrowserChrome, sidebarWidth: 400 },
    sidebarVisible: false,
  }).layout;
  expect(hidden.preferences.sidebarWidth).toBe(400);
  expect(hidden.preferences.sidebarCollapsed).toBe(false);
  expect(hidden.effective.left).toBe(50);
  const restored = layout.configure({
    requestId: "workspace",
    expectedGeneration: hidden.generation,
    preferences: hidden.preferences,
    sidebarVisible: true,
  }).layout;
  expect(restored.effective.left).toBe(450);
});
