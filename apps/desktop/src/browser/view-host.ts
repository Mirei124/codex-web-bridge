import { browserCommandLimits } from "@cwb/runtime-core";
import { BrowserAutomationActivation } from "./automation-activation.js";
import { isBrowserBackground } from "./view-layer.js";
import { createHash, randomUUID } from "node:crypto";
import type { WebContentsView, View, WebContents, Session, BrowserWindowConstructorOptions } from "electron";
import { AgentBrowserDriver, type BrowserResult, type DriverOptions } from "./agent-browser-driver.js";
import { BrowserHostError, browserUrl, commandArgs, type BrowserCommand } from "./commands.js";
import { bounded, ScopedCdp } from "./scoped-cdp.js";

export type BrowserBounds = { x: number; y: number; width: number; height: number };
export interface ViewHostOptions {
  /** Trusted main-only creation mode; never starts an automation transport. */
  manual?: boolean;
  /** Server-validated stable Agent identity; never a renderer-supplied partition. */
  agentId: string;
  profileScope?: string;
  parent: Pick<View, "addChildView" | "removeChildView">;
  bounds: BrowserBounds;
  driver: DriverOptions;
  initialUrl?: string;
  /** Background means a composited sibling UNDER the workbench, never a detached invisible page. */
  hidden?: boolean;
  onGone?: () => void;
  /** Synchronous presentation barrier before an unsolicited document replacement. */
  onPageChanging?: () => void;
  canPopup?: () => boolean;
  onPopup?: (options: BrowserWindowConstructorOptions) => WebContents;
  onPageClose?: () => void;
}
const owners = new Map<string, BrowserTabPage>();
export function agentPartition(agentId: string, scope?: string): string {
  if (typeof agentId !== "string" || !agentId || agentId.length > 256 || /[\u0000-\u001f]/.test(agentId))
    throw new BrowserHostError("Agent 浏览器身份无效。");
  return `persist:cwb-browser-${createHash("sha256")
    .update(scope ? JSON.stringify([scope, agentId]) : agentId)
    .digest("hex")}`;
}
export function validateBounds(bounds: BrowserBounds): void {
  if (
    !bounds ||
    ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isSafeInteger) ||
    bounds.x < 0 ||
    bounds.y < 0 ||
    bounds.width < 1 ||
    bounds.height < 1 ||
    bounds.x + bounds.width > 32768 ||
    bounds.y + bounds.height > 32768
  )
    throw new BrowserHostError("浏览器显示区域无效。");
}

/** Main-owned isolated page, scoped transport and CLI; scheduling remains in the server. */
export class BrowserTabPage {
  private static ViewConstructor?: typeof WebContentsView;
  private state_: "starting" | "agent" | "fenced" | "human" | "closed" = "starting";
  private lifecycle?: Promise<void>;
  private attached = false;
  private closing = false;
  private view?: WebContentsView;
  private contents?: WebContents;
  private transport?: ScopedCdp;
  private driver?: AgentBrowserDriver;
  private session?: Session;
  private activation?: BrowserAutomationActivation;

  private constructor(
    private readonly options: ViewHostOptions,
    private readonly ownershipKey: string,
  ) {}
  /** Main-only presentation handle; never crosses preload. */
  get presentation() {
    if (!this.view || !this.contents || this.contents.isDestroyed()) throw new BrowserHostError("浏览器已关闭。");
    return { view: this.view, contents: this.contents };
  }
  get state(): string {
    return this.state_;
  }
  get generation(): string {
    if (this.state_ !== "agent" || !this.transport || this.transport.isFenced)
      throw new BrowserHostError("浏览器当前不可由 Agent 操作。");
    return this.transport.generation;
  }
  static async create(options: ViewHostOptions, ownershipKey: string, automate = true): Promise<BrowserTabPage> {
    const partition = agentPartition(options.agentId, options.profileScope);
    validateBounds(options.bounds);
    if (options.hidden && !isBrowserBackground(options.parent))
      throw new BrowserHostError("后台浏览器必须使用可信工作台兄弟层。");
    if (owners.has(ownershipKey)) throw new BrowserHostError("该 Agent 的浏览器已被占用。");
    if (options.initialUrl && options.initialUrl !== "about:blank") browserUrl(options.initialUrl);
    const host = new BrowserTabPage(options, ownershipKey);
    owners.set(ownershipKey, host);
    try {
      const { WebContentsView } = await import("electron");
      this.ViewConstructor = WebContentsView;
      host.assertStarting();
      host.view = new WebContentsView({
        webPreferences: {
          partition,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          nodeIntegrationInSubFrames: false,
          webviewTag: false,
          webSecurity: true,
        },
      });
      host.initialize();
      await bounded(
        host.view.webContents.loadURL(options.initialUrl ?? "about:blank"),
        15000,
        "浏览器初始网页加载超时。",
      );
      host.assertStarting();
      if (automate) await host.startAutomation();
      else host.state_ = "fenced";
      return host;
    } catch (error) {
      await host.close().catch(() => undefined); // rollback does not hide the original failure
      throw error;
    }
  }
  /** Adopt Electron's already-created child synchronously: recreating its URL loses opener. */
  static adopt(
    options: ViewHostOptions,
    ownershipKey: string,
    native: BrowserWindowConstructorOptions,
    expectedSession: Session,
  ): BrowserTabPage {
    const host = new BrowserTabPage(options, ownershipKey);
    owners.set(ownershipKey, host);
    if (!this.ViewConstructor) throw new BrowserHostError("浏览器尚未初始化。");
    host.contents = (native as BrowserWindowConstructorOptions & { webContents?: WebContents }).webContents;
    if (!host.contents) throw new BrowserHostError("弹窗缺少原生网页句柄。");
    const preferences = (
      host.contents as WebContents & { getLastWebPreferences(): Electron.WebPreferences }
    ).getLastWebPreferences();
    if (
      host.contents.session !== expectedSession ||
      !preferences.sandbox ||
      !preferences.contextIsolation ||
      preferences.nodeIntegration ||
      preferences.nodeIntegrationInSubFrames ||
      preferences.nodeIntegrationInWorker ||
      preferences.webviewTag ||
      preferences.webSecurity === false ||
      preferences.preload
    )
      throw new BrowserHostError("弹窗安全隔离配置无效。");
    host.view = new this.ViewConstructor({ webContents: host.contents });
    host.initialize();
    host.view.setVisible(false);
    host.state_ = "fenced";
    return host;
  }
  private initialize(): void {
    if (!this.view) throw new BrowserHostError("浏览器页面尚未创建。");
    this.session = this.view.webContents.session;
    this.contents = this.view.webContents;
    this.activation = new BrowserAutomationActivation(this.contents);
    this.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    this.session.setPermissionCheckHandler(() => false);
    this.session.setDevicePermissionHandler(() => false);
    this.session.on("will-download", this.onDownload);
    this.view.webContents.setWindowOpenHandler(({ url }) => {
      if (!this.options.onPopup || this.closing || !this.options.canPopup?.()) return { action: "deny" };
      try {
        if (url !== "about:blank") browserUrl(url);
      } catch {
        return { action: "deny" };
      }
      return {
        action: "allow",
        outlivesOpener: true,
        overrideBrowserWindowOptions: {
          webPreferences: {
            partition: agentPartition(this.options.agentId, this.options.profileScope),
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            nodeIntegrationInSubFrames: false,
            nodeIntegrationInWorker: false,
            webviewTag: false,
            webSecurity: true,
          },
        },
        createWindow: this.options.onPopup,
      };
    });
    (this.contents as NodeJS.EventEmitter).on("close", () => {
      if (!this.closing) this.options.onPageClose?.();
    });
    this.view.webContents.on("will-navigate", this.onNavigate);
    this.view.webContents.on("will-redirect", this.onNavigate);
    this.view.webContents.on("will-frame-navigate", this.onFrameNavigate);
    this.view.webContents.on("will-attach-webview", (event) => event.preventDefault());
    this.view.webContents.on("did-start-navigation", this.onNavigation);
    this.view.webContents.on("render-process-gone", this.onGone);
    this.view.webContents.on("destroyed", this.onGone);
    this.options.parent.addChildView(this.view);
    this.attached = true;
    this.view.setBounds(this.options.bounds);
  }
  private async startAutomation(): Promise<void> {
    if (!this.contents || this.contents.isDestroyed()) throw new BrowserHostError("浏览器页面已关闭。");
    // A revoked generation keeps cleanup handles until their strict close succeeds.
    await this.driver?.close();
    await this.activation?.restore();
    await this.transport?.close();
    this.assertStarting();
    this.transport = new ScopedCdp(this.contents.debugger);
    await this.transport.start();
    this.assertStarting();
    await bounded(
      this.contents.debugger.sendCommand("Page.setInterceptFileChooserDialog", { enabled: true }),
      5000,
      "浏览器文件选择门禁设置超时。",
    );
    this.assertStarting();
    this.driver = new AgentBrowserDriver(this.transport, this.options.driver);
    await this.driver.start();
    this.assertStarting();
    await this.activation?.enable();
    this.assertStarting();
    this.state_ = "agent";
  }
  /** A new lease always creates a fresh transport/ticket namespace on the SAME existing page. */
  async grant(): Promise<string> {
    if (this.lifecycle || !["fenced", "human"].includes(this.state_))
      throw new BrowserHostError("浏览器当前不可重新授权。");
    this.state_ = "starting";
    const work = this.startAutomation().catch(async (error) => {
      this.state_ = "fenced";
      this.transport?.fence();
      await this.driver?.stop();
      await this.activation?.restore();
      await this.transport?.close();
      throw error;
    });
    this.lifecycle = work.finally(() => {
      this.lifecycle = undefined;
    });
    await this.lifecycle;
    return this.generation;
  }
  /** Revoke automation without destroying the document or its persistent login state. */
  async release(): Promise<void> {
    await this.takeOver();
    this.state_ = "fenced";
  }
  private assertStarting(): void {
    if (this.state_ !== "starting") throw new BrowserHostError("浏览器启动已取消。");
  }
  /** Includes failed-start handles: shutdown can retry cleanup without releasing ownership early. */
  static async closeOwned(agentId: string): Promise<void> {
    await owners.get(agentId)?.close();
  }
  run(generation: string, command: BrowserCommand): Promise<BrowserResult> {
    if (this.state_ !== "agent" || !this.driver) throw new BrowserHostError("浏览器暂停期间不可自动操作。");
    if (command.kind === "screenshot") {
      commandArgs(command);
      return this.capture(generation);
    }
    return this.driver.run(generation, command);
  }
  /** Hidden compositor screenshots need Electron's capturer lifecycle across reused page generations. */
  private async capture(generation: string): Promise<BrowserResult> {
    const contents = this.contents;
    const assertCurrent = () => {
      if (!contents || contents.isDestroyed() || this.state_ !== "agent" || generation !== this.generation)
        throw new BrowserHostError("截图不属于当前自动浏览器占用。", "unknown");
    };
    assertCurrent();
    const image = await bounded(
      contents!.capturePage(undefined, { stayHidden: true, stayAwake: true }),
      15000,
      "网页截图结果尚未确认。",
    );
    assertCurrent();
    const png = image.toPNG();
    if (png.length > browserCommandLimits.png || png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a")
      throw new BrowserHostError("网页截图超过限制或格式无效。", "unknown");
    return { generation, png };
  }
  setBounds(bounds: BrowserBounds): void {
    validateBounds(bounds);
    if (!this.view || this.state_ === "closed") throw new BrowserHostError("浏览器已关闭。");
    this.view.setBounds(bounds);
  }
  takeOver(): Promise<void> {
    if (this.state_ === "human") return Promise.resolve();
    if (this.state_ === "closed") return Promise.reject(new BrowserHostError("浏览器已关闭。"));
    this.state_ = "fenced";
    this.transport?.fence();
    return (this.lifecycle ??= this.performTakeOver().finally(() => {
      this.lifecycle = undefined;
    }));
  }
  private async performTakeOver(): Promise<void> {
    await this.driver?.stop();
    await this.activation?.restore();
    await this.transport?.close();
    this.state_ = "human";
  }
  /** Caller persists a continue intent later; this method never submits model input. */
  async finishHuman(): Promise<{ agentId: string }> {
    if (this.state_ !== "human") throw new BrowserHostError("浏览器尚未完成人工接管。");
    // Keep fenced until the future server coordinator grants a fresh lease.
    this.state_ = "fenced";
    return { agentId: this.options.agentId };
  }
  close(): Promise<void> {
    if (this.state_ === "closed") return Promise.resolve();
    this.closing = true;
    this.state_ = "fenced";
    this.transport?.fence();
    if (this.lifecycle) return this.lifecycle.catch(() => undefined).then(() => this.close());
    return (this.lifecycle = this.performClose().finally(() => {
      this.lifecycle = undefined;
    }));
  }
  private async performClose(): Promise<void> {
    await this.driver?.close();
    let restorationError: unknown;
    try {
      await this.activation?.restore();
    } catch (error) {
      restorationError = error;
    }
    await this.transport?.close();
    if (this.view) {
      if (this.attached) {
        this.options.parent.removeChildView(this.view);
        this.attached = false;
      }
    }
    if (this.contents && !this.contents.isDestroyed()) {
      const contents = this.contents;
      let destroyed!: () => void;
      const exited = new Promise<void>((resolve) => {
        destroyed = resolve;
        contents.once("destroyed", destroyed);
      });
      try {
        contents.close({ waitForBeforeUnload: false });
        await bounded(exited, 3000, "浏览器网页尚未关闭。");
      } finally {
        contents.removeListener("destroyed", destroyed);
      }
    }
    if (this.contents && !this.contents.isDestroyed()) throw new BrowserHostError("浏览器网页尚未关闭。", "unknown");
    if (this.contents?.isDestroyed()) this.activation?.destroyed();
    // A crashed renderer may not acknowledge reset; only actual WC destruction can replace that ACK.
    if (restorationError && this.activation?.active) throw restorationError;
    this.session?.removeListener("will-download", this.onDownload);
    this.state_ = "closed";
    owners.delete(this.ownershipKey);
  }
  private readonly onDownload = (event: Electron.Event, item: Electron.DownloadItem) => {
    event.preventDefault();
    item.cancel();
  };
  private readonly onNavigate = (event: Electron.Event, url: string) => {
    try {
      browserUrl(url);
    } catch {
      event.preventDefault();
    }
  };
  private readonly onFrameNavigate = (event: Electron.Event & { url: string }) => {
    if (event.url === "about:blank") return;
    try {
      browserUrl(event.url);
    } catch {
      event.preventDefault();
    }
  };
  private readonly onNavigation = () => {
    this.driver?.invalidateRefs();
  };
  private readonly onGone = () => {
    if (this.state_ === "closed" || this.closing) return;
    this.state_ = "fenced";
    this.transport?.fence();
    this.options.onGone?.();
    void this.driver?.stop().catch(() => undefined); // crash fencing; explicit close still retries and reports cleanup failure
  };
}

export interface BrowserTabMetadata {
  readonly id: string;
  readonly selected: boolean;
}
/** Agent-owned tab container. Only the selected page can own an automation generation.
 * Background documents retain their own JavaScript; switching is not a page freeze.
 * These methods are main-only and are not renderer or model capability entry points.
 */
export class BrowserViewHost {
  private static readonly agents = new Map<string, BrowserViewHost>();
  private readonly tabs = new Map<string, BrowserTabPage>();
  private readonly handles = new Set<string>();
  private readonly closingTabs = new Set<string>();
  private readonly openers = new Map<string, string>();
  private selected?: string;
  private lifecycle?: Promise<unknown>;
  private closed = false;
  private closing = false;
  private closingWork?: Promise<void>;
  private returning = false;
  private recovery = false;
  private constructor(private readonly options: ViewHostOptions) {}
  static async create(options: ViewHostOptions): Promise<BrowserViewHost> {
    agentPartition(options.agentId, options.profileScope);
    validateBounds(options.bounds);
    const key = agentPartition(options.agentId, options.profileScope);
    if (this.agents.has(key)) throw new BrowserHostError("该 Agent 的浏览器已被占用。");
    const host = new BrowserViewHost(options);
    this.agents.set(key, host);
    try {
      await host.exclusive(async () => {
        await host.addPage(options.initialUrl, !options.manual);
        if (options.manual) await host.page.takeOver();
      });
      return host;
    } catch (error) {
      await host.close().catch(() => undefined); // Failed cleanup keeps the Agent and individual page handles owned.
      throw error;
    }
  }
  static async closeOwned(agentId: string, scope?: string): Promise<void> {
    await this.agents.get(agentPartition(agentId, scope))?.close();
  }
  private get page(): BrowserTabPage {
    const page = this.selected && this.tabs.get(this.selected);
    if (!page) throw new BrowserHostError("浏览器尚无选中标签。");
    return page;
  }
  get state(): string {
    return this.closed ? "closed" : (this.selected && this.tabs.get(this.selected)?.state) || "fenced";
  }
  get generation(): string {
    return this.page.generation;
  }
  get presentation() {
    return this.page.presentation;
  }
  listTabs(): readonly BrowserTabMetadata[] {
    return [...this.tabs.keys()].map((id) => ({ id, selected: id === this.selected }));
  }
  /** Main-only document metadata; sanitized by the trusted presenter before IPC. */
  tabContents(id: string): WebContents | undefined {
    return this.tabs.get(id)?.presentation.contents;
  }
  private pageOptions(id: string, initialUrl?: string): ViewHostOptions {
    return {
      ...this.options,
      initialUrl,
      onGone: () => {
        if (id === this.selected) this.options.onGone?.();
      },
      canPopup: () => !this.closing && !this.closed && this.handles.size < 32,
      onPopup: (native) => this.adoptPopup(native, id),
      onPageClose: () => this.pageRequestedClose(id),
    };
  }
  private adoptPopup(native: BrowserWindowConstructorOptions, opener: string): WebContents {
    if (this.closing || this.closed || this.handles.size >= 32)
      throw new BrowserHostError("浏览器正在关闭或标签数量达到上限。");
    const id = randomUUID();
    this.handles.add(id); // Own before constructing: even failed adoption remains strictly cleanable.
    const page = BrowserTabPage.adopt(this.pageOptions(id), id, native, this.page.presentation.contents.session);
    this.tabs.set(id, page);
    this.openers.set(id, opener);
    return page.presentation.contents;
  }
  private pageRequestedClose(id: string): void {
    const page = this.tabs.get(id);
    if (!page || this.closing) return;
    // Fence a selected page synchronously; never change the Server's generation behind its back.
    if (id === this.selected) {
      if (["human", "agent"].includes(page.state) && !this.lifecycle && !this.returning) {
        this.recovery = page.state === "agent";
        this.returning = true;
        this.options.onPageChanging?.();
        void this.closeTab(id, true)
          .catch(() => this.options.onGone?.())
          .finally(() => {
            this.returning = false;
          });
        return;
      }
      void page.release().catch(() => undefined);
      this.options.onGone?.();
      return;
    }
    this.closingTabs.add(id); // Synchronous: selection cannot race the deferred native-close cleanup.
    void Promise.resolve()
      .then(async () => {
        await page.close();
        this.tabs.delete(id);
        this.openers.delete(id);
        this.handles.delete(id);
        this.closingTabs.delete(id);
      })
      .catch(() => this.options.onGone?.());
  }
  private async addPage(url?: string, automate = true): Promise<string> {
    const id = randomUUID();
    this.handles.add(id);
    const page = await BrowserTabPage.create(this.pageOptions(id, url), id, automate);
    if (this.closing) {
      await page.close();
      throw new BrowserHostError("浏览器正在关闭。");
    }
    this.tabs.set(id, page);
    this.selected = id;
    return id;
  }
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    if (this.closed || this.closing || this.lifecycle)
      return Promise.reject(new BrowserHostError("浏览器标签控制正忙或已关闭。"));
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason: unknown) => void;
    const result = new Promise<T>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    this.lifecycle = result; // Install the gate before work can emit synchronous native events.
    try {
      resolve(work());
    } catch (error) {
      reject(error);
    }
    void result
      .finally(() => {
        if (this.lifecycle === result) this.lifecycle = undefined;
      })
      .catch(() => undefined);
    return result;
  }

  /** Explicitly creates and selects a tab; popup adoption is a separate capability. */
  createTab(url = "about:blank"): Promise<string> {
    if (url !== "about:blank") browserUrl(url);
    return this.exclusive(async () => {
      if (this.handles.size >= 32) throw new BrowserHostError("浏览器标签数量达到上限。");
      const previous = this.page;
      const mode = previous.state;
      if (!["agent", "human", "fenced"].includes(mode)) throw new BrowserHostError("浏览器当前不能新建标签。");
      await previous.release();
      previous.presentation.view.setVisible(false);
      const id = await this.addPage(url, mode === "agent");
      if (mode === "human") await this.page.takeOver();
      else if (mode === "fenced") await this.page.release();
      return id;
    });
  }
  selectTab(id: string): Promise<void> {
    return this.exclusive(async () => {
      if (this.closingTabs.has(id)) throw new BrowserHostError("浏览器标签正在关闭。");
      const next = this.tabs.get(id);
      if (!next) throw new BrowserHostError("浏览器标签不存在。");
      if (id === this.selected) {
        if (this.recovery) {
          await next.grant();
          this.recovery = false;
        }
        return;
      }
      const mode = this.page.state;
      if (!["agent", "human", "fenced"].includes(mode)) throw new BrowserHostError("浏览器当前不能切换标签。");
      await this.page.release();
      if (this.closingTabs.has(id) || !this.tabs.has(id)) throw new BrowserHostError("浏览器标签正在关闭。");
      this.page.presentation.view.setVisible(false);
      this.selected = id;
      next.presentation.view.setVisible(true);
      if (mode === "agent" || this.recovery) {
        await next.grant();
        this.recovery = false;
      } else if (mode === "human") await next.takeOver();
    });
  }
  closeTab(id: string, returning = false): Promise<void> {
    return this.exclusive(async () => {
      const page = this.tabs.get(id);
      if (!page) throw new BrowserHostError("浏览器标签不存在。");
      const mode = returning && this.recovery ? "fenced" : this.page.state;
      if (id === this.selected) await page.release();
      await page.close();
      this.tabs.delete(id);
      this.handles.delete(id);
      const opener = this.openers.get(id);
      this.openers.delete(id);
      if (id !== this.selected) return;
      const next =
        opener && this.tabs.has(opener) && !this.closingTabs.has(opener)
          ? opener
          : returning
            ? undefined
            : [...this.tabs.keys()].find((key) => !this.closingTabs.has(key));
      this.selected = next;
      if (!next) {
        await this.addPage(undefined, mode === "agent");
        if (mode === "human") await this.page.takeOver();
        else if (mode !== "agent") await this.page.release();
      } else {
        this.page.presentation.view.setVisible(true);
        if (mode === "agent") await this.page.grant();
        else if (mode === "human") await this.page.takeOver();
      }
    });
  }
  setBounds(bounds: BrowserBounds): void {
    validateBounds(bounds);
    this.options.bounds = bounds;
    for (const page of this.tabs.values()) page.setBounds(bounds);
  }
  /** Only an explicit Server-authorized tab selection can restore a normally closed selected page. */
  canRecover(command: BrowserCommand): boolean {
    return (
      this.recovery &&
      !this.returning &&
      !this.lifecycle &&
      !this.closing &&
      ["tabs_list", "tabs_select"].includes(command.kind)
    );
  }
  run(generation: string, command: BrowserCommand): Promise<BrowserResult> {
    if (this.lifecycle || this.closing) throw new BrowserHostError("浏览器标签切换期间不可自动操作。");
    return this.page.run(generation, command);
  }
  grant(): Promise<string> {
    return this.exclusive(() => this.page.grant());
  }
  release(): Promise<void> {
    this.recovery = false;
    return this.exclusive(() => this.page.release());
  }
  takeOver(): Promise<void> {
    this.recovery = false;
    return this.exclusive(() => this.page.takeOver());
  }
  finishHuman(): Promise<{ agentId: string }> {
    return this.exclusive(() => this.page.finishHuman());
  }
  close(): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (this.closingWork) return this.closingWork;
    this.closing = true;
    // Defer cleanup only after installing the shared close promise; all entry points are already sealed.
    this.closingWork = Promise.resolve()
      .then(() => this.closeAll())
      .finally(() => {
        this.closingWork = undefined;
      });
    for (const page of this.tabs.values()) void page.takeOver().catch(() => undefined);
    return this.closingWork;
  }
  private async closeAll(): Promise<void> {
    // Revoke immediately, including a page whose creation/selection is still settling.
    const stops = [...this.tabs.values()].map((page) => page.close());
    const results = await Promise.allSettled([...stops, this.lifecycle]);
    const failures = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    // Retry original handles as well, including a failed create which never returned a page.
    const cleanup = await Promise.allSettled([...this.handles].map((id) => BrowserTabPage.closeOwned(id)));
    const errors = cleanup.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    if (errors.length || failures.length)
      throw new AggregateError(
        [...failures, ...errors].map((r) => r.reason),
        [
          "浏览器标签尚未确认关闭。",
          ...failures.map((r) => String(r.reason)),
          ...errors.map((r) => String(r.reason)),
        ].join(" "),
      );
    this.closed = true;
    this.tabs.clear();
    this.handles.clear();
    BrowserViewHost.agents.delete(agentPartition(this.options.agentId, this.options.profileScope));
  }
}
