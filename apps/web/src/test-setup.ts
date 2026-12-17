import "@testing-library/jest-dom/vitest";
import { beforeEach, vi } from "vitest";
if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = function () {};
// jsdom has no layout observer. Component geometry tests supply explicit rectangles;
// real resize and drag behavior is checked separately in the browser.
if (typeof ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class implements ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
// Each test starts in a fresh document location, as a real isolated browser page would.
beforeEach(() => window.history.replaceState(null, "", "/"));

// The production shared central dock now mounts in all Workbench integration tests.
// jsdom has no CSS layout; provide only this feature's virtual viewport so its
// selected pane can mount. Pixel sizes, drag and clipping remain browser checks.
const measureElement = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.closest(".conversation-dock") ? new DOMRect(0, 0, 1000, 600) : measureElement.call(this);
  });
});
