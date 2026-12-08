import { BrowserChromeLayout } from "./chrome-layout.js";
import { randomUUID } from "node:crypto";
import type { BaseWindow, WebContents, WebContentsView } from "electron";
import {
  type ConfigureBrowserChrome,
  type BrowserLayout,
  type BrowserPanelIdentity,
  type BrowserDesktopBridge,
} from "@cwb/desktop-contracts";
import { browserReturnPosition, type BrowserSnapshot } from "@cwb/runtime-core";
import type { BrowserBounds } from "./view-host.js";
import type { BrowserViewLayer } from "./view-layer.js";
import { browserUrl } from "./commands.js";
import { BrowserInputShield } from "./input-shield.js";
interface Page {
  readonly state: string;
  readonly presentation: { view: WebContentsView; contents: WebContents };
  setBounds(bounds: BrowserBounds): void;
  listTabs(): readonly { id: string; selected: boolean }[];
  tabContents(id: string): WebContents | undefined;
  createTab(): Promise<string>;
  selectTab(id: string): Promise<void>;
  closeTab(id: string): Promise<void>;
}
interface Shield {
  readonly view: WebContentsView;
  close(): Promise<void>;
}
interface Selection extends BrowserPanelIdentity {
  frame: string;
  agentId: string;
  sequence: number;
  chromeGeneration: number;
  bounds?: BrowserBounds;
  revision: number;
  takeoverId?: string;
  humanSessionId?: string;
  humanConfirmed: boolean;
}
export type HumanNavigationInput = Parameters<BrowserDesktopBridge["navigateBrowserPanel"]>[0];
const identity = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
const conflict = () => Object.assign(Error("浏览器展示或接管状态已变化，请重新核对。"), { statusCode: 409 });
/** Main-owned presentation only. Never creates a page/lease or sends a continuation. */
export class BrowserPresenter {
  private current?: Selection;
  private readonly chrome: BrowserChromeLayout;
  private pending?: { frame: string; nonce: string; token: object };
  private shield?: Shield;
  private shieldCreating?: Promise<Shield>;
  private closed = false;
  private epoch = 0;
  private tabFlight?: string;
  private shieldUnavailable = false;
  private nav = new Map<
    string,
    {
      identity: string;
      ticket: string;
      panelNonce: string;
      frame: string;
      result: Promise<{ id: string; outcome: "applied" | "unknown" }>;
    }
  >();
  constructor(
    private readonly options: {
      window: BaseWindow;
      workbench: WebContents;
      layer: Pick<BrowserViewLayer, "present" | "syncViewport">;
      page(agentId: string): Page | undefined;
      snapshot(agentId: string): Promise<BrowserSnapshot>;
      createShield?: (lost: () => void) => Promise<Shield>;
    },
  ) {
    this.chrome = new BrowserChromeLayout(() => {
      // Wayland decorators can change the content height after the last resize event.
      options.layer.syncViewport();
      const [width, height] = options.window.getContentSize(),
        zoom = options.workbench.getZoomFactor();
      return { width: width / zoom, height: height / zoom, zoom };
    }, this.invalidate);
    options.window.on("resize", this.viewportChanged);
    options.workbench.on("zoom-changed", this.viewportChanged);
    options.workbench.on("did-start-navigation", this.invalidate);
    options.workbench.on("render-process-gone", this.invalidate);
    options.workbench.on("destroyed", this.invalidate);
  }
  private readonly viewportChanged = () => {
    if (!this.closed) this.chrome.invalidate();
  };
  readChrome(_frame: string) {
    if (this.closed) throw conflict();
    return this.chrome.read();
  }
  configureChrome(_frame: string, input: ConfigureBrowserChrome) {
    if (this.closed) throw conflict();
    return this.chrome.configure(input);
  }
  /** Synchronous control/viewport barrier; no asynchronous polling window. */
  readonly invalidate = (): void => {
    if (this.closed) return;
    this.epoch++;
    this.current = undefined;
    this.pending = undefined;
    this.options.layer.present();
  };
  transition(agentId: string): void {
    if (this.current?.agentId === agentId || this.tabFlight === agentId || this.pending) this.invalidate();
  }
  returnPosition(agentId: string): string | undefined {
    const page = this.options.page(agentId);
    if (!page || page.state === "closed") return;
    return browserReturnPosition(page.presentation.contents.getURL());
  }
  async metadata(agentId: string) {
    if (!identity(agentId)) throw Object.assign(Error("浏览器身份无效。"), { statusCode: 400 });
    await this.options.snapshot(agentId); // Validate a local Agent using the service, including absent-page empty state.
    const page = this.options.page(agentId);
    if (!page || page.state === "closed")
      return { agentId, hasPage: false, title: "", url: "", canGoBack: false, canGoForward: false };
    const contents = page.presentation.contents;
    let url = "";
    try {
      const actual = contents.getURL();
      url = actual === "about:blank" ? actual : browserUrl(actual);
    } catch {
      /* Never expose another scheme or embedded credentials. */
    }
    const safeDocument = (contents: WebContents) => {
      let url = "";
      try {
        const actual = contents.getURL();
        url = actual === "about:blank" ? actual : browserUrl(actual);
      } catch {
        /* Never expose privileged schemes or credentials. */
      }
      return {
        title: contents
          .getTitle()
          .replace(/[\u0000-\u001f]/g, " ")
          .slice(0, 512),
        url,
      };
    };
    return {
      agentId,
      hasPage: true,
      nativeState: page.state,
      tabs: page.listTabs().map((tab) => {
        const contents = page.tabContents(tab.id);
        return { ...tab, ...(contents ? safeDocument(contents) : { title: "", url: "" }) };
      }),
      title: contents
        .getTitle()
        .replace(/[\u0000-\u001f]/g, " ")
        .slice(0, 512),
      url,
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
    };
  }
  cancel(frame: string, nonce: string): void {
    if (!identity(nonce)) throw Object.assign(Error("浏览器面板身份无效。"), { statusCode: 400 });
    if (
      (this.current?.frame === frame && this.current.panelNonce === nonce) ||
      (this.pending?.frame === frame && this.pending.nonce === nonce)
    )
      this.invalidate();
  }
  async select(
    frame: string,
    input: { agentId: string; panelNonce: string; chromeGeneration: number },
  ): Promise<BrowserPanelIdentity> {
    if (this.closed || this.shieldUnavailable || this.tabFlight) throw conflict();
    if (!identity(input?.agentId) || !identity(input?.panelNonce))
      throw Object.assign(Error("浏览器面板身份无效。"), { statusCode: 400 });
    if (input.chromeGeneration !== this.chrome.read().generation) {
      this.invalidate();
      throw conflict();
    }
    this.invalidate();
    this.options.layer.syncViewport();
    const pending = (this.pending = { frame, nonce: input.panelNonce, token: {} });
    const snapshot = await this.options.snapshot(input.agentId);
    if (this.pending !== pending || this.closed) throw conflict();
    if (!snapshot.available || !this.options.page(input.agentId)) throw Error("该 Agent 尚无可显示的本机网页。");
    if (!this.shield) {
      this.shieldCreating ??= (this.options.createShield ?? BrowserInputShield.create)(() => {
        this.shieldUnavailable = true;
        this.invalidate();
      })
        .then((value) => {
          this.shield = value;
          return value;
        })
        .finally(() => {
          this.shieldCreating = undefined;
        });
      await this.shieldCreating;
    }
    if (this.pending !== pending || this.closed) throw conflict();
    if (this.chrome.read().generation !== input.chromeGeneration || this.pending !== pending) throw conflict();
    this.current = {
      chromeGeneration: input.chromeGeneration,
      frame,
      agentId: input.agentId,
      panelNonce: input.panelNonce,
      ticket: randomUUID(),
      sequence: 0,
      revision: snapshot.humanSession?.revision ?? snapshot.state.revision,
      humanSessionId: snapshot.humanSession?.id,
      humanConfirmed: snapshot.humanSession
        ? snapshot.humanSession.phase === "human"
        : snapshot.state.phase === "human",
      takeoverId: snapshot.state.takeoverId,
    };
    this.pending = undefined;
    return { panelNonce: this.current.panelNonce, ticket: this.current.ticket };
  }
  private selection(frame: string, input: BrowserPanelIdentity): Selection {
    const current = this.current;
    if (
      this.closed ||
      !current ||
      current.frame !== frame ||
      current.ticket !== input?.ticket ||
      current.panelNonce !== input?.panelNonce
    )
      throw conflict();
    return current;
  }
  hide(frame: string, input: BrowserPanelIdentity): void {
    this.selection(frame, input);
    this.invalidate();
  }
  layout(frame: string, input: BrowserLayout): boolean {
    const canonical = this.chrome.read();
    const current = this.selection(frame, input);
    if (input.chromeGeneration !== canonical.generation || current.chromeGeneration !== canonical.generation) {
      this.invalidate();
      throw conflict();
    }
    if (!Number.isSafeInteger(input.sequence) || input.sequence <= current.sequence) throw conflict();
    current.sequence = input.sequence;
    try {
      this.options.layer.syncViewport();
      const [width, height] = this.options.window.getContentSize();
      const zoom = this.options.workbench.getZoomFactor();
      const viewport = input.viewport,
        rect = input.rect;
      if (
        !viewport ||
        !rect ||
        ![viewport.width, viewport.height, rect.x, rect.y, rect.width, rect.height, zoom].every(Number.isFinite) ||
        zoom <= 0 ||
        zoom > 8 ||
        viewport.width <= 0 ||
        viewport.height <= 0 ||
        rect.x < 0 ||
        rect.y < 0 ||
        rect.width <= 0 ||
        rect.height <= 0 ||
        Math.abs(viewport.width * zoom - width) > 2 ||
        Math.abs(viewport.height * zoom - height) > 2
      )
        throw Object.assign(Error("浏览器显示区域无效。"), { statusCode: 400 });
      const { left, top, workspaceHidden } = canonical.effective;
      if (workspaceHidden) {
        this.options.layer.present();
        return false;
      }
      const x = Math.max(left, rect.x),
        y = Math.max(top, rect.y);
      const right = Math.min(viewport.width, rect.x + rect.width),
        bottom = Math.min(viewport.height, rect.y + rect.height);
      if (right - x < 32 || bottom - y < 32) {
        this.options.layer.present();
        return false;
      }
      const bounds = {
        x: Math.ceil(x * zoom),
        y: Math.ceil(y * zoom),
        width: Math.floor((right - x) * zoom),
        height: Math.floor((bottom - y) * zoom),
      };
      const page = this.options.page(current.agentId);
      if (this.shieldUnavailable || !page || !["agent", "human"].includes(page.state)) {
        this.options.layer.present();
        return false;
      }
      const boundsChanged =
        !current.bounds ||
        Object.keys(bounds).some(
          (key) => bounds[key as keyof BrowserBounds] !== current.bounds![key as keyof BrowserBounds],
        );
      // Same geometry must not demote/refocus a human page on every poll.
      if (boundsChanged) {
        this.options.layer.present();
        page.setBounds(bounds);
        this.shield?.view.setBounds(bounds);
        current.bounds = bounds;
      }
      const view = page.presentation.view;
      if (page.state === "human" && current.humanConfirmed) this.options.layer.present(view);
      else {
        const shield = this.shield?.view;
        if (!shield) return false;
        this.options.layer.present(view, shield);
      }
      return true;
    } catch (error) {
      this.options.layer.present();
      throw error;
    }
  }
  navigate(frame: string, input: HumanNavigationInput): Promise<{ id: string; outcome: "applied" | "unknown" }> {
    const selection = this.selection(frame, input);
    if (
      !identity(input.id) ||
      (input.expectedHumanSessionId !== undefined
        ? !identity(input.expectedHumanSessionId) ||
          input.expectedTakeoverId !== undefined ||
          input.expectedHumanSessionId !== selection.humanSessionId
        : !identity(input.expectedTakeoverId) || !!selection.humanSessionId) ||
      !Number.isSafeInteger(input.expectedRevision) ||
      input.expectedRevision !== selection.revision ||
      input.expectedTakeoverId !== selection.takeoverId ||
      !input.navigation ||
      !["back", "forward", "reload", "url", "tabs_create", "tabs_select", "tabs_close"].includes(input.navigation.kind)
    )
      throw conflict();
    if (input.navigation.kind === "url") browserUrl(input.navigation.url);
    if (
      (input.navigation.kind === "tabs_select" || input.navigation.kind === "tabs_close") &&
      !identity(input.navigation.tabId)
    )
      throw conflict();
    const signature = JSON.stringify({ frame, input });
    const old = this.nav.get(input.id);
    if (old) {
      if (old.identity !== signature) throw conflict();
      return old.result;
    }
    if (this.nav.size >= 10000) throw Error("浏览器导航记录已达到上限。");
    const request = structuredClone(input);
    const result = this.dispatchNavigation(frame, request);
    this.nav.set(request.id, {
      identity: signature,
      ticket: request.ticket,
      panelNonce: request.panelNonce,
      frame,
      result,
    });
    return result;
  }
  private async dispatchNavigation(
    frame: string,
    input: HumanNavigationInput,
  ): Promise<{ id: string; outcome: "applied" | "unknown" }> {
    const current = this.selection(frame, input);
    const snapshot = await this.options.snapshot(current.agentId);
    this.selection(frame, input);
    const page = this.options.page(current.agentId);
    if (!this.matchesHuman(snapshot, input) || page?.state !== "human") throw conflict();
    const action = input.navigation;
    if (action.kind === "tabs_create" || action.kind === "tabs_select" || action.kind === "tabs_close") {
      if (this.tabFlight || (action.kind !== "tabs_create" && !page.listTabs().some((tab) => tab.id === action.tabId)))
        throw conflict();
      this.tabFlight = current.agentId;
      this.invalidate(); // Old tickets/layout cannot reveal the replacement document.
      const epoch = this.epoch;
      try {
        if (action.kind === "tabs_create") await page.createTab();
        else if (action.kind === "tabs_select") await page.selectTab(action.tabId);
        else await page.closeTab(action.tabId);
        const after = await this.options.snapshot(current.agentId);
        const confirmed = this.epoch === epoch && page.state === "human" && this.matchesHuman(after, input);
        return { id: input.id, outcome: confirmed ? "applied" : "unknown" };
      } catch {
        return { id: input.id, outcome: "unknown" };
      } finally {
        this.tabFlight = undefined;
      }
    }
    const contents = page.presentation.contents;
    try {
      if (action.kind === "url") await contents.loadURL(browserUrl(action.url));
      else if (action.kind === "reload") contents.reload();
      else if (action.kind === "back") {
        if (contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
      } else if (contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
      return { id: input.id, outcome: "applied" };
    } catch {
      return { id: input.id, outcome: "unknown" };
    }
  }
  private matchesHuman(snapshot: BrowserSnapshot, input: HumanNavigationInput): boolean {
    if (input.expectedHumanSessionId !== undefined)
      return (
        snapshot.humanSession?.phase === "human" &&
        snapshot.humanSession.id === input.expectedHumanSessionId &&
        snapshot.humanSession.revision === input.expectedRevision
      );
    return (
      !snapshot.humanSession &&
      snapshot.state.phase === "human" &&
      snapshot.state.takeoverId === input.expectedTakeoverId &&
      snapshot.state.revision === input.expectedRevision
    );
  }
  inspectNavigation(
    frame: string,
    input: BrowserPanelIdentity & { id: string },
  ): Promise<{ id: string; outcome: "applied" | "unknown" }> {
    const old = this.nav.get(input.id);
    if (!old || old.ticket !== input.ticket || old.panelNonce !== input.panelNonce || old.frame !== frame)
      return Promise.resolve({ id: input.id, outcome: "unknown" });
    return old.result;
  }
  async close(): Promise<void> {
    this.invalidate();
    this.closed = true;
    await this.shieldCreating?.catch(() => undefined);
    const results = await Promise.allSettled([this.shield?.close(), BrowserInputShield.closeOwned()]);
    const errors = results.filter((v): v is PromiseRejectedResult => v.status === "rejected").map((v) => v.reason);
    if (errors.length) throw new AggregateError(errors, "浏览器展示资源清理未确认。");
    this.options.window.removeListener("resize", this.viewportChanged);
    this.options.workbench.removeListener("zoom-changed", this.viewportChanged);
    this.options.workbench.removeListener("did-start-navigation", this.invalidate);
    this.options.workbench.removeListener("render-process-gone", this.invalidate);
    this.options.workbench.removeListener("destroyed", this.invalidate);
  }
}
