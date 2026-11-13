import type { WebContents } from "electron";
import { bounded } from "./scoped-cdp.js";
/** Owned automation-only rendering state. Never promotes the view or calls native focus(). */
export class BrowserAutomationActivation {
  private originalThrottling?: boolean;
  private focusUnconfirmed = false;
  constructor(private readonly contents: WebContents) {}
  get active(): boolean {
    return this.originalThrottling !== undefined || this.focusUnconfirmed;
  }
  async enable(): Promise<void> {
    if (this.active) await this.restore();
    this.originalThrottling = this.contents.getBackgroundThrottling();
    this.contents.setBackgroundThrottling(false);
    if (this.contents.getBackgroundThrottling()) throw Error("自动网页渲染状态未确认。");
    // Set BEFORE dispatch: a lost acknowledgement must still require explicit restoration.
    this.focusUnconfirmed = true;
    await bounded(
      this.contents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true }),
      5000,
      "自动网页激活未确认。",
    );
  }
  async restore(): Promise<void> {
    if (!this.active) return;
    if (this.contents.isDestroyed()) {
      this.destroyed();
      return;
    }
    const errors: unknown[] = [];
    if (this.focusUnconfirmed) {
      try {
        await bounded(
          this.contents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: false }),
          5000,
          "自动网页激活尚未撤销。",
        );
        this.focusUnconfirmed = false;
      } catch (error) {
        errors.push(error);
      }
    }
    if (this.originalThrottling !== undefined) {
      try {
        this.contents.setBackgroundThrottling(this.originalThrottling);
        if (this.contents.getBackgroundThrottling() !== this.originalThrottling) throw Error("网页后台状态尚未恢复。");
        this.originalThrottling = undefined;
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) throw new AggregateError(errors, "自动网页激活状态尚未确认恢复。");
  }
  /** Actual renderer destruction is an alternative cleanup proof, not an inferred successful reset. */
  destroyed(): void {
    if (!this.contents.isDestroyed()) throw Error("网页尚未确认销毁。");
    this.focusUnconfirmed = false;
    this.originalThrottling = undefined;
  }
}
