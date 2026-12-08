import type { CanonicalBrowserChrome, ConfigureBrowserChrome } from "./browser-chrome.js";
import type {
  BrowserSnapshot,
  BrowserReturnDetails,
  BrowserHumanReturnInput,
  BrowserHumanSession,
  BrowserOperation,
  BrowserReviewSummary,
  BrowserReviewConfirmation,
} from "@cwb/runtime-core";
/** Header fallback for isolated BrowserPage callers. Native protection comes from canonical chrome geometry. */
export const browserPanelInsets = { top: 224, narrowTop: 304, narrowWidth: 900 } as const;
export interface BrowserPanelIdentity {
  panelNonce: string;
  ticket: string;
}
export interface BrowserLayout extends BrowserPanelIdentity {
  sequence: number;
  chromeGeneration: number;
  viewport: { width: number; height: number };
  rect: { x: number; y: number; width: number; height: number };
}
export type BrowserHumanNavigation =
  | { kind: "back" | "forward" | "reload" }
  | { kind: "tabs_create" }
  | { kind: "url"; url: string }
  | { kind: "tabs_select" | "tabs_close"; tabId: string };
export interface BrowserPageMetadata {
  agentId: string;
  hasPage: boolean;
  title: string;
  url: string;
  canGoBack: boolean;
  canGoForward: boolean;
  tabs?: readonly { id: string; selected: boolean; title: string; url: string }[];
  nativeState?: string;
}
export type BrowserHumanControl =
  | { action: "open"; agentId: string; sessionId: string; expectedRevision: number }
  | ({
      action: "close";
      agentId: string;
      sessionId: string;
      requestId: string;
      expectedRevision: number;
      handoff?: boolean;
    } & BrowserHumanReturnInput)
  | { action: "inspect"; agentId: string; sessionId: string };
export interface BrowserDesktopBridge {
  readBrowserChromeLayout(): Promise<CanonicalBrowserChrome>;
  configureBrowserChrome(input: ConfigureBrowserChrome): Promise<{ requestId: string; layout: CanonicalBrowserChrome }>;
  controlBrowserHumanSession(input: BrowserHumanControl): Promise<BrowserHumanSession>;
  browserPageMetadata(agentId: string): Promise<BrowserPageMetadata>;
  browserReview(agentId: string): Promise<BrowserReviewSummary>;
  confirmBrowserReview(input: {
    agentId: string;
    requestId: string;
    fingerprint: string;
  }): Promise<BrowserReviewConfirmation>;
  browserReviewReceipt(requestId: string): Promise<BrowserReviewConfirmation>;
  browserPages(): Promise<BrowserSnapshot[]>;
  browserPage(agentId: string): Promise<BrowserSnapshot>;
  takeOverBrowser(input: {
    agentId: string;
    id: string;
    expectedRevision: number;
    expectedLeaseId: string;
    cancelRequestId?: string;
  }): Promise<BrowserSnapshot>;
  finishBrowser(input: {
    agentId: string;
    takeoverId: string;
    details?: BrowserReturnDetails;
    requestId: string;
    expectedRevision: number;
  }): Promise<BrowserSnapshot>;
  browserOperation(id: string): Promise<BrowserOperation>;
  reconcileBrowser(input: { agentId: string; id: string }): Promise<BrowserSnapshot>;
  selectBrowserPanel(input: {
    agentId: string;
    panelNonce: string;
    chromeGeneration: number;
  }): Promise<BrowserPanelIdentity>;
  cancelBrowserPanel(panelNonce: string): Promise<void>;
  layoutBrowserPanel(input: BrowserLayout): Promise<boolean>;
  hideBrowserPanel(input: BrowserPanelIdentity): Promise<void>;
  navigateBrowserPanel(
    input: BrowserPanelIdentity & {
      id: string;
      expectedTakeoverId?: string;
      expectedHumanSessionId?: string;
      expectedRevision: number;
      navigation: BrowserHumanNavigation;
    },
  ): Promise<{ id: string; outcome: "applied" | "unknown" }>;
  inspectBrowserNavigation(
    input: BrowserPanelIdentity & { id: string },
  ): Promise<{ id: string; outcome: "applied" | "unknown" }>;
}
