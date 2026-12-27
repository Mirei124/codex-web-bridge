import {
  canonicalBrowserChrome,
  defaultBrowserChrome,
  normalizeBrowserChrome,
  type BrowserChromePreferences,
  type CanonicalBrowserChrome,
  type DesktopBridge,
  type DesktopState,
} from "@cwb/desktop-contracts";
import { IntentStore } from "../store/intent-store";
import { randomId } from "../random-id";
import { errorMessage } from "../client";
import type { BrowserClient } from "../features/browser/client";
type Phase = "idle" | "preparing" | "editing" | "saving" | "error";
interface State {
  confirmed: BrowserChromePreferences;
  draft: BrowserChromePreferences;
  display: CanonicalBrowserChrome;
  phase: Phase;
  native: boolean;
  error?: string;
}
export interface ChromeDrag {
  active(): boolean;
  change(patch: Partial<BrowserChromePreferences>): void;
  end(cancel?: boolean): void;
}

const same = (a: BrowserChromePreferences, b: BrowserChromePreferences) =>
  a.railWidth === b.railWidth && a.sidebarWidth === b.sidebarWidth && a.sidebarCollapsed === b.sidebarCollapsed;
/** Client display state only. Covers never stop, resume or replay any execution. */
export class ChromeLayoutClient extends IntentStore<State> {
  protected state: State;
  private sidebarVisible = true;
  private configuring?: Promise<Awaited<ReturnType<DesktopBridge["configureBrowserChrome"]>>>;
  private epoch = 0;
  private serial = 0;
  private marker?: string;
  private drag?: ChromeDrag;
  private basis?: CanonicalBrowserChrome;
  private release?: () => void;
  private covering?: Promise<() => void>;
  constructor(
    private readonly bridge: DesktopBridge,
    private readonly browser: BrowserClient,
    private readonly viewport = () => ({ width: window.innerWidth, height: window.innerHeight, zoom: 1 }),
    private readonly settle = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  ) {
    super();
    const preferred = { ...defaultBrowserChrome, sidebarCollapsed: this.viewport().width <= 760 };
    this.state = {
      confirmed: preferred,
      draft: preferred,
      display: canonicalBrowserChrome(preferred, this.viewport(), 1),
      phase: "idle",
      native: false,
    };
  }
  private display(preferences = this.state.draft) {
    return canonicalBrowserChrome(
      preferences,
      this.state.native && this.basis ? this.basis.viewport : this.viewport(),
      this.basis?.generation ?? 1,
      this.sidebarVisible,
    );
  }
  private async configure(input: Parameters<DesktopBridge["configureBrowserChrome"]>[0]) {
    const flight = this.bridge.configureBrowserChrome(input);
    this.configuring = flight;
    try {
      return await flight;
    } finally {
      if (this.configuring === flight) this.configuring = undefined;
    }
  }
  private valid(epoch: number, token: number) {
    return epoch === this.epoch && token === this.serial;
  }
  private async cover(epoch: number) {
    if (this.release) return;
    const flight = (this.covering ??= this.browser.coverPresentation());
    let release: () => void;
    try {
      release = await flight;
    } finally {
      if (this.covering === flight) this.covering = undefined;
    }
    if (epoch !== this.epoch) {
      release();
      throw Error("原布局来源已结束。");
    }
    this.release = release;
  }
  private reveal() {
    const release = this.release;
    this.release = undefined;
    release?.();
  }
  private apply(value: CanonicalBrowserChrome) {
    // Native replies are validated again at this presentation boundary.
    const expected = canonicalBrowserChrome(value.preferences, value.viewport, value.generation, value.sidebarVisible);
    const fields = (a: object, b: object) =>
      Object.keys(a).length === Object.keys(b).length &&
      Object.entries(a).every(([key, item]) => item === (b as Record<string, unknown>)[key]);
    if (
      Object.keys(value).length !== 5 ||
      !["generation", "preferences", "effective", "viewport", "sidebarVisible"].every((key) => key in value) ||
      !fields(expected.preferences, value.preferences) ||
      !fields(expected.effective, value.effective) ||
      !fields(expected.viewport, value.viewport)
    )
      throw Error("原生布局回执无效，请重新读取。");
    const actual = this.viewport();
    if (Math.abs(value.viewport.width - actual.width) > 2 || Math.abs(value.viewport.height - actual.height) > 2)
      throw Error("窗口尺寸已变化，请重新读取布局。");
    this.basis = value;
  }
  connect(desktop: DesktopState) {
    const marker = JSON.stringify([desktop.instanceId, desktop.status, desktop.browserControl]);
    if (marker === this.marker) return;
    this.marker = marker;
    this.drag = undefined;
    this.epoch++;
    this.serial++;
    this.browser.setChromeGeneration(undefined);
    this.reveal();
    this.covering = undefined;
    this.basis = undefined;
    const native = !!desktop.instanceId && desktop.status === "ready" && desktop.browserControl === "native";
    this.update({
      native,
      phase: "idle",
      error: undefined,
      draft: this.state.confirmed,
      display: this.display(this.state.confirmed),
    });
    if (native)
      void this.begin().then((ready) => {
        if (ready) return this.finish();
      });
  }
  get presentationReady() {
    return this.state.native && this.state.phase === "idle" && !!this.basis;
  }
  async begin(): Promise<boolean> {
    if (this.state.phase === "editing") return true;
    if (this.state.phase === "preparing" || this.state.phase === "saving") return false;
    const epoch = this.epoch,
      token = ++this.serial;
    this.update({ phase: "preparing", error: undefined });
    try {
      if (this.state.native) {
        await this.cover(epoch);
        await this.configuring?.catch(() => undefined);
        if (!this.valid(epoch, token)) return false;
        const current = await this.bridge.readBrowserChromeLayout();
        if (!this.valid(epoch, token)) return false;
        this.apply(current);
      }
      this.update({ phase: "editing", draft: this.state.confirmed, display: this.display(this.state.confirmed) });
      return true;
    } catch (error) {
      if (this.valid(epoch, token))
        this.update({ phase: "error", error: errorMessage(error, "原网页尚未确认隐藏，布局未改变。") });
      return false;
    }
  }
  startDrag(): ChromeDrag | undefined {
    if (this.state.phase !== "idle" || this.drag) return;
    let patch: Partial<BrowserChromePreferences> | undefined;
    let ending: boolean | undefined;
    const active = () => this.drag === drag;
    const complete = () => {
      if (ending) {
        void this.refresh();
        return;
      }
      this.drag = undefined;
      void this.finish();
    };
    const drag: ChromeDrag = {
      active,
      change: (next) => {
        if (!active() || ending !== undefined) return;
        patch = next;
        this.change(next);
      },
      end: (cancel = false) => {
        if (!active() || (ending !== undefined && !cancel)) return;
        ending = cancel;
        if (this.state.phase === "editing") complete();
      },
    };
    this.drag = drag;
    if (this.state.native && this.browser.hasPanel) {
      void this.begin().then((prepared) => {
        if (!active()) return;
        if (!prepared) {
          this.drag = undefined;
          return;
        }
        if (patch && ending !== true) this.change(patch);
        if (ending !== undefined) complete();
      });
    } else {
      const token = ++this.serial;
      if (this.state.native) {
        // This excludes a native panel entering the page while the DOM moves.
        const epoch = this.epoch;
        void this.cover(epoch).catch((error) => {
          if (this.valid(epoch, token) && active()) {
            this.drag = undefined;
            this.update({
              phase: "error",
              display: this.display(this.state.confirmed),
              error: errorMessage(error, "布局调整尚未确认安全隐藏。"),
            });
          }
        });
      }
      this.update({ phase: "editing", draft: this.state.confirmed, error: undefined });
    }
    return drag;
  }
  cancelDrag() {
    this.drag?.end(true);
  }
  change(patch: Partial<BrowserChromePreferences>) {
    if (this.state.phase !== "editing") return;
    const draft = normalizeBrowserChrome({ ...this.state.draft, ...patch });
    this.update({ draft, display: this.display(draft) });
  }
  async set(patch: Partial<BrowserChromePreferences>) {
    if (this.state.phase !== "idle" || this.drag) return;
    if (!this.state.native) {
      const preferred = normalizeBrowserChrome({ ...this.state.draft, ...patch });
      this.update({
        confirmed: preferred,
        draft: preferred,
        display: this.display(preferred),
        phase: "idle",
        error: undefined,
      });
      return;
    }
    const epoch = this.epoch;
    const preparing = this.begin();
    const token = this.serial;
    if (!(await preparing) || !this.valid(epoch, token)) return;
    this.change(patch);
    await this.finish();
  }
  setSidebarVisible(visible: boolean) {
    if (this.sidebarVisible === visible) return;
    this.sidebarVisible = visible;
    if (!this.state.native) {
      this.update({ display: this.display() });
      return;
    }
    void this.refresh();
  }
  async refresh() {
    const hadDrag = !!this.drag;
    this.drag = undefined;
    if (!this.state.native) {
      if (hadDrag) {
        this.update({ phase: "idle", draft: this.state.confirmed, display: this.display(this.state.confirmed) });
      } else this.update({ display: this.display() });
      return;
    }
    const epoch = this.epoch,
      token = ++this.serial;
    this.browser.setChromeGeneration(undefined);
    this.update({ phase: "preparing" });
    try {
      await this.cover(epoch);
      // A dispatched CAS may already be committed even if its local ACK is stale.
      // Wait for that original attempt, then read authoritative generation; never replay it.
      await this.configuring?.catch(() => undefined);
      if (!this.valid(epoch, token)) return;
      let current = await this.bridge.readBrowserChromeLayout();
      if (!this.valid(epoch, token)) return;
      this.apply(current);
      if (current.sidebarVisible !== this.sidebarVisible) {
        const requestId = randomId();
        const ack = await this.configure({
          requestId,
          expectedGeneration: current.generation,
          preferences: current.preferences,
          sidebarVisible: this.sidebarVisible,
        });
        if (!this.valid(epoch, token)) return;
        if (
          ack.requestId !== requestId ||
          ack.layout.generation <= current.generation ||
          ack.layout.sidebarVisible !== this.sidebarVisible ||
          !same(ack.layout.preferences, current.preferences)
        )
          throw Error("页面布局回执不匹配，请重新读取。");
        current = ack.layout;
        this.apply(current);
      }
      this.update({
        confirmed: current.preferences,
        draft: current.preferences,
        display: this.display(current.preferences),
        phase: "idle",
        error: undefined,
      });
      this.browser.setChromeGeneration(current.generation);
      await this.settle();
      if (this.valid(epoch, token)) this.reveal();
    } catch (error) {
      if (this.valid(epoch, token))
        this.update({ phase: "error", error: errorMessage(error, "布局尚未核对，网页保持隐藏。") });
    }
  }
  async finish() {
    if (this.state.phase !== "editing") return;
    const epoch = this.epoch,
      token = ++this.serial,
      preferred = this.state.draft;
    this.update({ phase: "saving", error: undefined });
    try {
      if (!this.state.native) {
        this.update({ confirmed: preferred, draft: preferred, display: this.display(preferred), phase: "idle" });
        return;
      }
      await this.cover(epoch);
      if (!this.valid(epoch, token)) return;
      // Commit using a verified native generation.
      if (!this.basis) {
        const current = await this.bridge.readBrowserChromeLayout();
        if (!this.valid(epoch, token)) return;
        this.apply(current);
      }
      const basis = this.basis!;
      let result = basis;
      if (!same(preferred, basis.preferences) || basis.sidebarVisible !== this.sidebarVisible) {
        const requestId = randomId();
        const ack = await this.configure({
          requestId,
          expectedGeneration: basis.generation,
          preferences: preferred,
          sidebarVisible: this.sidebarVisible,
        });
        if (!this.valid(epoch, token)) return;
        if (
          ack.requestId !== requestId ||
          ack.layout.generation <= basis.generation ||
          ack.layout.sidebarVisible !== this.sidebarVisible ||
          !same(ack.layout.preferences, preferred)
        )
          throw Error("原布局保存回执不匹配，请只读核对后重试。");
        result = ack.layout;
      }
      this.apply(result);
      this.update({
        confirmed: result.preferences,
        draft: result.preferences,
        display: this.display(result.preferences),
        phase: "idle",
        error: undefined,
      });
      this.browser.setChromeGeneration(result.generation);
      await this.settle();
      if (this.valid(epoch, token)) this.reveal();
    } catch (error) {
      if (this.valid(epoch, token)) {
        this.browser.setChromeGeneration(undefined);
        this.update({
          phase: "error",
          display: this.display(this.state.confirmed),
          error: errorMessage(error, "布局未确认，网页保持隐藏；请读取当前布局后重试。"),
        });
      }
    }
  }
  dispose() {
    this.marker = undefined;
    this.basis = undefined;
    this.drag = undefined;
    this.epoch++;
    this.serial++;
    this.browser.setChromeGeneration(undefined);
    this.reveal();
    this.covering = undefined;
    this.update({
      native: false,
      phase: "idle",
      draft: this.state.confirmed,
      display: this.display(this.state.confirmed),
    });
  }
}
