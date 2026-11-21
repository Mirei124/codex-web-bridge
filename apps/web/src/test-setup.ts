import "@douyinfe/semi-ui/react19-adapter";
import "@testing-library/jest-dom/vitest";
import { beforeEach } from "vitest";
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
