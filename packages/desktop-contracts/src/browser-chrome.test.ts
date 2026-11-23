import { expect, it } from "vitest";
import { canonicalBrowserChrome, defaultBrowserChrome, normalizeBrowserChrome } from "./browser-chrome.js";
it("snaps the rail at a fixed midpoint and bounds finite integer preferences", () => {
  expect(normalizeBrowserChrome({ ...defaultBrowserChrome, railWidth: 104 }).railWidth).toBe(50);
  expect(normalizeBrowserChrome({ ...defaultBrowserChrome, railWidth: 105 }).railWidth).toBe(160);
  expect(normalizeBrowserChrome({ ...defaultBrowserChrome, railWidth: 4000, sidebarWidth: 0 })).toMatchObject({
    railWidth: 200,
    sidebarWidth: 196,
  });
  for (const value of [NaN, Infinity, -1, 1.5])
    expect(() => normalizeBrowserChrome({ ...defaultBrowserChrome, railWidth: value })).toThrow();
  expect(() => normalizeBrowserChrome({ ...defaultBrowserChrome, foreign: 1 } as never)).toThrow();
});
it("preserves explicit narrow navigation without overflow and restores preferred sizes when space returns", () => {
  const preferred = { railWidth: 200, sidebarWidth: 420, sidebarCollapsed: false };
  const narrow = canonicalBrowserChrome(preferred, { width: 360, height: 740, zoom: 1 }, 1);
  expect(narrow.effective).toMatchObject({
    railWidth: 50,
    sidebarWidth: 310,
    left: 360,
    workspaceHidden: true,
    sidebarCollapsed: false,
  });
  expect(narrow.preferences).toEqual(preferred);
  expect(
    canonicalBrowserChrome({ ...preferred, sidebarCollapsed: true }, { width: 360, height: 740, zoom: 1 }, 2).effective,
  ).toMatchObject({ railWidth: 50, left: 50, workspaceHidden: false });
  expect(canonicalBrowserChrome(preferred, { width: 1280, height: 800, zoom: 1 }, 3).effective).toMatchObject({
    railWidth: 200,
    sidebarWidth: 420,
    left: 620,
    workspaceHidden: false,
    top: 304,
  });
});
it("keeps tiny viewport regions nonnegative and derives the top guard from the remaining width", () => {
  for (const width of [0, 20, 49, 50, 240])
    for (const height of [0, 20, 223, 303]) {
      const value = canonicalBrowserChrome(defaultBrowserChrome, { width, height, zoom: 1 }, 1);
      expect(value.effective.left).toBeGreaterThanOrEqual(0);
      expect(value.effective.left).toBeLessThanOrEqual(width);
      expect(value.effective.top).toBeLessThanOrEqual(height);
    }
  expect(canonicalBrowserChrome(defaultBrowserChrome, { width: 1280, height: 800, zoom: 1 }, 1).effective.top).toBe(
    224,
  );
});
