import { routeToHash, type WorkbenchRoute } from "./routes";
export const browserLeaveError = "原网页尚未确认隐藏，暂时保留此页。请再次选择目标页面以重试。";
/** One leave in flight is shared by every competing request, even if hasPanel changes mid-leave. */
export class NavigationController {
  private epoch = 0;
  private leaving?: Promise<void>;
  constructor(
    private readonly options: {
      current: () => WorkbenchRoute;
      hasPanel: () => boolean;
      leave: () => Promise<void>;
      commit: (route: WorkbenchRoute) => void;
      error: (message?: string) => void;
      collapse: (target: WorkbenchRoute) => void;
      allow?: (target: WorkbenchRoute) => boolean;
    },
  ) {}
  capture() {
    const epoch = this.epoch;
    return () => epoch === this.epoch;
  }
  cancel() {
    this.epoch++;
  }
  async navigate(
    target: WorkbenchRoute,
    commit = this.options.commit,
    message?: string,
    alreadyAllowed = false,
  ): Promise<boolean> {
    const epoch = ++this.epoch;
    if (routeToHash(target) === routeToHash(this.options.current()) && !this.leaving) {
      this.options.collapse(target);
      commit(target);
      this.options.error(message);
      return true;
    }
    if (!alreadyAllowed && this.options.allow?.(target) === false) return false;
    this.options.collapse(target);
    try {
      if (!this.leaving && this.options.hasPanel()) {
        const leaving = Promise.resolve().then(() => this.options.leave());
        this.leaving = leaving;
        void leaving.then(
          () => {
            if (this.leaving === leaving) this.leaving = undefined;
          },
          () => {
            if (this.leaving === leaving) this.leaving = undefined;
          },
        );
      }
      if (this.leaving) await this.leaving;
      if (epoch !== this.epoch) return false;
      commit(target);
      this.options.error(message);
      return true;
    } catch {
      if (epoch === this.epoch) this.options.error(browserLeaveError);
      return false;
    }
  }
}
