import { NavigationController } from "./controller";
import { invalidRouteMessage, routeFromHash, routeToHash, type WorkbenchRoute } from "./routes";
const indexKey = "cwbWorkbenchIndex";
/** History traversals are rolled back before the guard, then replayed only after its acknowledgement.
 * No push/replace on a known traversal: rejection preserves both the entry and the history cursor. */
export class HashNavigationHistory {
  private index: number;
  private intent = 0;
  private moving?: { index: number; done: () => void; promise: Promise<void> };
  private active = true;
  private initialRestored = false;
  private restoringInitial?: Promise<void>;
  private readonly initialHash: string;
  constructor(
    private readonly options: {
      window: Window;
      controller: NavigationController;
      current: () => WorkbenchRoute;
      commit: (route: WorkbenchRoute) => void;
      resolve: (route: WorkbenchRoute) => Promise<WorkbenchRoute | undefined>;
      error: (message: string) => void;
    },
  ) {
    const { window } = options;
    this.index = this.readIndex() ?? 0;
    this.initialHash = window.location.hash;
    window.history.replaceState({ ...window.history.state, [indexKey]: this.index }, "");
    window.addEventListener("popstate", this.onPop);
    window.addEventListener("hashchange", this.onHash);
  }
  dispose() {
    this.active = false;
    this.intent++;
    this.options.controller.cancel();
    this.options.window.removeEventListener("popstate", this.onPop);
    this.options.window.removeEventListener("hashchange", this.onHash);
    this.moving?.done();
  }
  private readIndex(): number | undefined {
    const value = this.options.window.history.state?.[indexKey];
    return Number.isSafeInteger(value) ? value : undefined;
  }
  private write(route: WorkbenchRoute, replace: boolean) {
    if (!replace && routeToHash(route) === routeToHash(this.options.current())) {
      this.options.commit(route);
      return;
    }
    const { window } = this.options;
    if (!replace) this.index++;
    window.history[replace ? "replaceState" : "pushState"](
      { ...window.history.state, [indexKey]: this.index },
      "",
      routeToHash(route),
    );
    this.options.commit(route);
  }
  navigate(route: WorkbenchRoute, alreadyAllowed = false) {
    const intent = ++this.intent;
    this.options.controller.cancel();
    const perform = () => {
      if (!this.active || intent !== this.intent) return false;
      return this.options.controller.navigate(route, (target) => this.write(target, false), undefined, alreadyAllowed);
    };
    if (this.moving)
      return this.moving.promise.then(async () => {
        if (!this.active || intent !== this.intent) return false;
        await this.move(this.index);
        return perform();
      });
    return perform();
  }
  async restoreInitial() {
    if (this.intent || this.initialRestored) return;
    if (this.restoringInitial) return this.restoringInitial;
    const pending = this.resolveHash(this.initialHash, 0, (route) => {
      this.initialRestored = true;
      this.write(route, true);
    }).finally(() => {
      if (this.restoringInitial === pending) this.restoringInitial = undefined;
    });
    this.restoringInitial = pending;
    return pending;
  }
  private async resolveHash(hash: string, intent: number, commit: (route: WorkbenchRoute) => void) {
    try {
      const parsed = routeFromHash(hash);
      const route = parsed ? await this.options.resolve(parsed) : undefined;
      if (!this.active || intent !== this.intent) return;
      await this.options.controller.navigate(
        route ?? { kind: "welcome" },
        commit,
        route ? undefined : invalidRouteMessage,
      );
    } catch {
      if (this.active && intent === this.intent) this.options.error("暂时无法读取链接目标，请检查连接后重试。");
    }
  }
  private move(index: number): Promise<void> {
    const actual = this.readIndex();
    if (actual === index) return Promise.resolve();
    let done!: () => void;
    const promise = new Promise<void>((resolve) => {
      done = resolve;
    });
    this.moving = { index, done, promise };
    this.options.window.history.go(index - (actual ?? this.index));
    return promise;
  }
  private onPop = () => {
    const actual = this.readIndex();
    if (this.moving && actual === this.moving.index) {
      const moving = this.moving;
      this.moving = undefined;
      moving.done();
      return;
    }
    if (actual === undefined || actual === this.index) return;
    const hash = this.options.window.location.hash;
    if (this.moving) {
      const intent = ++this.intent;
      this.options.controller.cancel();
      void this.moving.promise.then(async () => {
        if (!this.active || intent !== this.intent) return;
        await this.traverse(actual, hash, intent);
      });
      return;
    }
    const intent = ++this.intent;
    this.options.controller.cancel();
    void this.traverse(actual, hash, intent);
  };
  private async traverse(destination: number, hash: string, intent: number) {
    await this.move(this.index);
    if (!this.active || intent !== this.intent) return;
    await this.resolveHash(hash, intent, (route) => {
      void this.move(destination).then(() => {
        if (!this.active || intent !== this.intent) return;
        this.index = destination;
        // Invalid links replace only their own entry after the successful guarded traversal.
        this.write(route, true);
      });
    });
  }
  private onHash = () => {
    // Traversal also emits hashchange. Only a manually edited fragment lacks an entry index.
    if (this.moving || this.readIndex() !== undefined) return;
    const hash = this.options.window.location.hash;
    const intent = ++this.intent;
    this.options.controller.cancel();
    // A native fragment edit creates exactly one entry, with no state. Give it an index
    // so the same rollback/replay protocol handles it and subsequent back/forward.
    this.options.window.history.replaceState({ [indexKey]: this.index + 1 }, "");
    void this.traverse(this.index + 1, hash, intent);
  };
}
