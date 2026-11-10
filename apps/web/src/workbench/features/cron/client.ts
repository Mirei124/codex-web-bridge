import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { CronSnapshot } from "@cwb/runtime-core";
export interface CronDraft {
  id: string;
  name: string;
  expression: string;
  conversationId: string;
  input: string;
}
export class CronClient {
  draft: CronDraft = this.newDraft();
  unconfirmedCreate?: CronDraft;
  readonly manualIds = new Map<string, string>();
  private state: { snapshot?: CronSnapshot; error?: string; loading: boolean } = { loading: false };
  private readonly listeners = new Set<() => void>();
  private generation = 0;
  private refreshId = 0;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(readonly bridge: DesktopBridge) {}
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  start(): () => void {
    const generation = ++this.generation;
    const update = async () => {
      if (generation !== this.generation) return;
      await this.refresh();
      if (generation === this.generation)
        this.timer = setTimeout(() => {
          void update();
        }, 2000);
    };
    void update();
    return () => {
      if (generation !== this.generation) return;
      this.generation++;
      this.refreshId++;
      if (this.timer) clearTimeout(this.timer);
      this.timer = undefined;
    };
  }
  async refresh(): Promise<void> {
    const generation = this.generation,
      id = ++this.refreshId;
    this.set({ ...this.state, loading: true });
    try {
      const snapshot = await this.bridge.cronSnapshot();
      if (generation !== this.generation || id !== this.refreshId) return;
      this.set({ snapshot, loading: false });
    } catch (error) {
      if (generation !== this.generation || id !== this.refreshId) return;
      this.set({ ...this.state, loading: false, error: error instanceof Error ? error.message : "无法读取计划" });
    }
  }
  async create(): Promise<void> {
    const submitted = this.unconfirmedCreate ?? { ...this.draft };
    try {
      await this.bridge.createCronPlan(submitted);
    } catch (error) {
      const status = (error as { statusCode?: number })?.statusCode;
      if (!(typeof status === "number" && status >= 400 && status < 500)) this.unconfirmedCreate = submitted;
      throw error;
    }
    this.unconfirmedCreate = undefined;
    // Preserve any newer edits; a failed/lost ACK retains the original ID for explicit retry.
    if (JSON.stringify(this.draft) === JSON.stringify(submitted)) this.draft = this.newDraft();
    else if (this.draft.id === submitted.id) this.draft = { ...this.draft, id: crypto.randomUUID() };
    await this.refresh();
  }
  async run(id: string): Promise<void> {
    const requestId = this.manualIds.get(id) ?? crypto.randomUUID();
    this.manualIds.set(id, requestId);
    await this.bridge.runCronPlan({ id, requestId });
    this.manualIds.delete(id);
    await this.refresh();
  }
  private newDraft(): CronDraft {
    return { id: crypto.randomUUID(), name: "", expression: "0 9 * * *", conversationId: "", input: "" };
  }
  private set(state: typeof this.state): void {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
