import {
  canonicalBrowserChrome,
  defaultBrowserChrome,
  validateConfigureBrowserChrome,
  type BrowserChromeViewport,
  type ConfigureBrowserChrome,
} from "@cwb/desktop-contracts";
/** One main-owned native presentation lifetime. Renderer cannot assign generations. */
export class BrowserChromeLayout {
  private generation = 1;
  private sidebarVisible = true;
  private preferences = { ...defaultBrowserChrome };
  private viewport?: BrowserChromeViewport;
  constructor(
    private readonly measure: () => BrowserChromeViewport,
    private readonly hide: () => void,
  ) {}
  private refresh() {
    const next = this.measure();
    canonicalBrowserChrome(this.preferences, next, this.generation, this.sidebarVisible);
    if (
      this.viewport &&
      (next.width !== this.viewport.width || next.height !== this.viewport.height || next.zoom !== this.viewport.zoom)
    ) {
      this.hide();
      this.generation++;
    }
    this.viewport = next;
  }
  invalidate() {
    this.hide();
    this.generation++;
    this.viewport = this.measure();
  }
  read() {
    this.refresh();
    return canonicalBrowserChrome(this.preferences, this.viewport!, this.generation, this.sidebarVisible);
  }
  configure(input: ConfigureBrowserChrome) {
    const validated = validateConfigureBrowserChrome(input);
    const preferences = validated.preferences;
    this.refresh();
    if (!Number.isSafeInteger(input.expectedGeneration) || input.expectedGeneration !== this.generation)
      throw Object.assign(Error("布局版本已变化，请读取当前布局后重试。"), { statusCode: 409 });
    this.hide(); // Failure must not commit a preference or ACK.
    this.preferences = preferences;
    this.sidebarVisible = validated.sidebarVisible;
    this.generation++;
    return { requestId: input.requestId, layout: this.read() };
  }
}
