import { vi } from "vitest";
import {
  canonicalBrowserChrome,
  defaultBrowserChrome,
  normalizeBrowserChrome,
  type BrowserDesktopBridge,
} from "@cwb/desktop-contracts";
const unavailable = async (): Promise<never> => {
  throw Error("Browser fixture not configured");
};
export function browserTestBridge() {
  let preferences = { ...defaultBrowserChrome },
    generation = 1,
    sidebarVisible = true;
  const layout = () =>
    canonicalBrowserChrome(
      preferences,
      { width: window.innerWidth, height: window.innerHeight, zoom: 1 },
      generation,
      sidebarVisible,
    );
  return {
    browserPageMetadata: vi.fn<BrowserDesktopBridge["browserPageMetadata"]>(unavailable),
    browserReview: vi.fn<BrowserDesktopBridge["browserReview"]>(unavailable),
    confirmBrowserReview: vi.fn<BrowserDesktopBridge["confirmBrowserReview"]>(unavailable),
    browserReviewReceipt: vi.fn<BrowserDesktopBridge["browserReviewReceipt"]>(unavailable),
    browserPages: vi.fn<BrowserDesktopBridge["browserPages"]>(async () => []),
    browserPage: vi.fn<BrowserDesktopBridge["browserPage"]>(unavailable),
    takeOverBrowser: vi.fn<BrowserDesktopBridge["takeOverBrowser"]>(unavailable),
    controlBrowserHumanSession: vi.fn<BrowserDesktopBridge["controlBrowserHumanSession"]>(unavailable),
    finishBrowser: vi.fn<BrowserDesktopBridge["finishBrowser"]>(unavailable),
    browserOperation: vi.fn<BrowserDesktopBridge["browserOperation"]>(unavailable),
    reconcileBrowser: vi.fn<BrowserDesktopBridge["reconcileBrowser"]>(unavailable),
    readBrowserChromeLayout: vi.fn<BrowserDesktopBridge["readBrowserChromeLayout"]>(async () => layout()),
    configureBrowserChrome: vi.fn<BrowserDesktopBridge["configureBrowserChrome"]>(async (input) => {
      if (input.expectedGeneration !== generation) throw Object.assign(Error("Fixture CAS"), { statusCode: 409 });
      preferences = normalizeBrowserChrome(input.preferences);
      sidebarVisible = input.sidebarVisible;
      generation++;
      return { requestId: input.requestId, layout: layout() };
    }),
    selectBrowserPanel: vi.fn<BrowserDesktopBridge["selectBrowserPanel"]>(unavailable),
    cancelBrowserPanel: vi.fn<BrowserDesktopBridge["cancelBrowserPanel"]>(unavailable),
    layoutBrowserPanel: vi.fn<BrowserDesktopBridge["layoutBrowserPanel"]>(unavailable),
    hideBrowserPanel: vi.fn<BrowserDesktopBridge["hideBrowserPanel"]>(unavailable),
    navigateBrowserPanel: vi.fn<BrowserDesktopBridge["navigateBrowserPanel"]>(unavailable),
    inspectBrowserNavigation: vi.fn<BrowserDesktopBridge["inspectBrowserNavigation"]>(unavailable),
  } satisfies BrowserDesktopBridge;
}
