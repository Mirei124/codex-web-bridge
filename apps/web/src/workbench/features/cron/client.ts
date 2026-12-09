import { randomId } from "../../random-id";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import {
  cronBashDefaults,
  type CronBashInput,
  type CronPlan,
  type CronSnapshot,
  type CronScheduleInput,
} from "@cwb/runtime-core";
export type CronBridge = Pick<
  DesktopBridge,
  | "cronRunDetails"
  | "cronSnapshot"
  | "cronManualReceipt"
  | "createCronPlan"
  | "editCronPlan"
  | "enableCronPlan"
  | "runCronPlan"
  | "stopCronBash"
  | "cancelCronPending"
  | "deleteCronPlan"
>;
interface ScheduleDraft {
  mode: "periodic" | "once";
  expression: string;
  localAt: string;
}
const schedule = (draft: ScheduleDraft): CronScheduleInput =>
  draft.mode === "once" ? { localAt: draft.localAt } : { expression: draft.expression };

interface ActionDraft {
  action: "message" | "bash";
  input: string;
  bash: CronBashInput;
}
const content = (draft: ActionDraft) => (draft.action === "bash" ? { bash: draft.bash } : { input: draft.input });

export interface CronDraft extends ScheduleDraft, ActionDraft {
  id: string;
  name: string;
  conversationId: string;
}
export interface CronEdit extends ScheduleDraft, ActionDraft {
  plan: CronPlan;
  name: string;
}
export type CronIntent =
  | { kind: "create"; input: Parameters<CronBridge["createCronPlan"]>[0] }
  | { kind: "edit"; input: Parameters<CronBridge["editCronPlan"]>[0] }
  | { kind: "enable"; input: Parameters<CronBridge["enableCronPlan"]>[0] }
  | { kind: "run"; input: Parameters<CronBridge["runCronPlan"]>[0] }
  | { kind: "stop"; input: Parameters<CronBridge["stopCronBash"]>[0] }
  | { kind: "cancel"; input: Parameters<CronBridge["cancelCronPending"]>[0] }
  | { kind: "delete"; input: { id: string } }
  | { kind: "restored"; input: { id: string }; action: string };
export interface CronUnknown {
  intent: CronIntent;
  observed: boolean;
  requestId?: string;
  instanceId?: string;
}
interface State {
  snapshot?: CronSnapshot;
  error?: string;
  readError?: string;
  notice?: string;
  loading: boolean;
  busy?: string;
  pending?: CronUnknown;
}
const known = (error: unknown) => {
  const code = (error as { statusCode?: number })?.statusCode;
  return typeof code === "number" && code >= 400 && code < 500;
};
/** UI lifetime never owns an in-flight write or its original intent. */
export class CronClient {
  draft: CronDraft = this.newDraft();
  editing?: CronEdit;
  confirmDelete?: string;
  private state: State = { loading: false };
  private readonly listeners = new Set<() => void>();
  private generation = 0;
  private refreshId = 0;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(readonly bridge: CronBridge) {}
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  patchDraft(patch: Partial<CronDraft>) {
    this.draft = { ...this.draft, ...patch };
    this.emit();
  }
  beginEdit(plan: CronPlan) {
    if (this.locked() || this.state.busy) return;
    this.editing = {
      plan,
      name: plan.name,
      mode: plan.once ? "once" : "periodic",
      expression: plan.expression ?? "0 9 * * *",
      localAt: plan.once?.localAt ?? "",
      action: plan.action.type === "bash" ? "bash" : "message",
      input: typeof plan.action.payload.input === "string" ? plan.action.payload.input : "",
      bash:
        plan.action.type === "bash"
          ? {
              command: String(plan.action.payload.command),
              timeoutSeconds: Number(plan.action.payload.timeoutSeconds),
              retries: Number(plan.action.payload.retries),
              failure: plan.action.payload.failure === "continue" ? "continue" : "pause",
              notify:
                plan.action.payload.notify === "always"
                  ? "always"
                  : plan.action.payload.notify === "failure"
                    ? "failure"
                    : "none",
            }
          : { ...cronBashDefaults, command: "" },
    };
    this.emit();
  }
  patchEdit(patch: Partial<Omit<CronEdit, "plan">>) {
    if (this.editing) {
      this.editing = { ...this.editing, ...patch };
      this.emit();
    }
  }
  endEdit() {
    if (this.locked() || this.state.busy) return;
    this.editing = undefined;
    this.emit();
  }
  setDelete(id?: string) {
    if (this.locked() || this.state.busy) return;
    this.confirmDelete = id;
    this.emit();
  }
  locked() {
    return !!this.state.pending;
  }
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
  invalidate() {
    // The adapter fences transport generations; this only revokes prior manual read permission.
    this.set({
      ...this.state,
      loading: false,
      busy: this.state.busy === "check" ? undefined : this.state.busy,
      pending: this.state.pending ? { ...this.state.pending, observed: false } : undefined,
    });
  }
  async refresh(): Promise<boolean> {
    const generation = this.generation,
      id = ++this.refreshId;
    this.set({ ...this.state, loading: true });
    try {
      const snapshot = await this.bridge.cronSnapshot();
      if (generation !== this.generation || id !== this.refreshId) return false;
      this.set({ ...this.state, snapshot, loading: false, readError: undefined });
      return true;
    } catch (error) {
      if (generation === this.generation && id === this.refreshId)
        this.set({ ...this.state, loading: false, readError: error instanceof Error ? error.message : "无法读取计划" });
      return false;
    }
  }
  async create() {
    return this.mutate({ kind: "create", input: this.createInput() });
  }
  async saveEdit() {
    if (!this.editing) return;
    const { plan, name } = this.editing;
    return this.mutate({
      kind: "edit",
      input: {
        id: plan.id,
        expectedRevision: plan.revision,
        name,
        ...schedule(this.editing),
        ...content(this.editing),
      },
    });
  }
  async enable(id: string, enabled: boolean) {
    return this.mutate({ kind: "enable", input: { id, enabled } });
  }
  async run(id: string, expectedRevision?: number) {
    return this.mutate({
      kind: "run",
      input: { id, requestId: randomId(), ...(expectedRevision === undefined ? {} : { expectedRevision }) },
    });
  }
  async stop(id: string, runId: string) {
    return this.mutate({ kind: "stop", input: { id, runId } });
  }
  async cancel(id: string, runId: string) {
    return this.mutate({ kind: "cancel", input: { id, runId } });
  }
  async remove(id: string) {
    return this.mutate({ kind: "delete", input: { id } });
  }
  private async mutate(intent: CronIntent) {
    if (this.locked() || this.state.busy) throw Error("先核对原操作，不会重复提交。");
    this.refreshId++;
    this.set({ ...this.state, busy: intent.kind, error: undefined, notice: undefined });
    try {
      let result: CronPlan | undefined;
      switch (intent.kind) {
        case "create":
          result = await this.bridge.createCronPlan(intent.input);
          break;
        case "edit":
          result = await this.bridge.editCronPlan(intent.input);
          break;
        case "enable":
          await this.bridge.enableCronPlan(intent.input);
          break;
        case "run":
          await this.bridge.runCronPlan(intent.input);
          break;
        case "stop":
          await this.bridge.stopCronBash(intent.input);
          break;
        case "cancel":
          await this.bridge.cancelCronPending(intent.input);
          break;
        case "delete":
          await this.bridge.deleteCronPlan(intent.input.id);
          break;
        case "restored":
          throw Error("历史操作仅允许只读核对");
      }
      // A late ACK must not clear typing entered after submission or after navigating away.
      if (intent.kind === "create") this.advanceDraft(intent.input);
      if (intent.kind === "edit" && this.editing?.plan.id === intent.input.id) {
        const current = schedule(this.editing);
        const unchanged =
          this.editing.name === intent.input.name &&
          this.editing.input === (intent.input.input ?? this.editing.input) &&
          JSON.stringify(content(this.editing).bash) === JSON.stringify(intent.input.bash) &&
          current.expression === intent.input.expression &&
          current.localAt === intent.input.localAt;
        if (unchanged) this.editing = undefined;
        else if (result) this.editing = { ...this.editing, plan: result };
      }
      if (intent.kind === "delete" && this.confirmDelete === intent.input.id) this.confirmDelete = undefined;
      this.set({ ...this.state, busy: undefined, notice: "操作已确认" });
    } catch (error) {
      this.set({
        ...this.state,
        busy: undefined,
        pending: known(error) ? undefined : { intent, observed: false },
        error: error instanceof Error ? error.message : "操作结果需要核对",
      });
      throw error;
    }
    await this.refresh();
  }
  /** Only a matching durable manual-request receipt proves this particular trigger. */
  async checkUnknown() {
    const pending = this.state.pending;
    if (!pending || this.state.busy) return;
    this.set({ ...this.state, busy: "check", error: undefined, notice: undefined });
    try {
      if (pending.intent.kind === "run") {
        const { id, requestId } = pending.intent.input;
        const receipt = await this.bridge.cronManualReceipt({ id, requestId });
        if (this.state.pending !== pending) return;
        if (receipt.planId !== pending.intent.input.id || receipt.requestId !== pending.intent.input.requestId)
          throw Error("原触发回执身份不匹配");
        if (receipt.state === "found") {
          if (receipt.run.planId !== pending.intent.input.id) throw Error("原触发运行身份不匹配");
          this.set({ ...this.state, pending: undefined, busy: undefined, notice: "已找到原触发记录；未重复触发。" });
          await this.refresh();
          return;
        }
      }
      const observed = await this.refresh();
      if (this.state.pending === pending)
        this.set({
          ...this.state,
          busy: undefined,
          pending: { ...pending, observed },
          notice: observed
            ? "已读取当前状态；这不能证明原操作是否提交，请人工核对。"
            : "仍无法核对原操作，继续保留锁定。",
        });
    } catch (error) {
      if (this.state.pending === pending)
        this.set({
          ...this.state,
          busy: undefined,
          pending: { ...pending, observed: false },
          readError: error instanceof Error ? error.message : "无法核对原操作",
        });
    }
  }
  finishUnknown() {
    const pending = this.state.pending;
    if (!pending?.observed || this.state.busy) return;
    if (pending.intent.kind === "create") this.advanceDraft(pending.intent.input);
    if (pending.intent.kind === "restored" && this.draft.id === pending.intent.input.id)
      this.draft = { ...this.draft, id: randomId() };
    // Ending uncertainty is not permission to adopt an externally changed edit baseline.
    this.confirmDelete = undefined;
    this.set({ ...this.state, pending: undefined, error: undefined, notice: "已结束本次核对；不会撤销或重发原提交。" });
  }
  restoreUnknown(pending: CronUnknown) {
    if (this.state.busy || this.state.pending) return;
    this.set({ ...this.state, pending: { ...pending, observed: false }, notice: "已恢复原操作索引，仅允许只读核对。" });
  }
  private createInput(): Parameters<CronBridge["createCronPlan"]>[0] {
    const { id, name, conversationId } = this.draft;
    return { id, name, conversationId, ...content(this.draft), ...schedule(this.draft) };
  }
  private advanceDraft(original: Parameters<CronBridge["createCronPlan"]>[0]) {
    if (JSON.stringify(this.createInput()) === JSON.stringify(original)) this.draft = this.newDraft();
    else if (this.draft.id === original.id) this.draft = { ...this.draft, id: randomId() };
  }
  private newDraft(): CronDraft {
    return {
      id: randomId(),
      name: "",
      action: "message",
      bash: { ...cronBashDefaults, command: "" },
      mode: "periodic",
      expression: "0 9 * * *",
      localAt: "",
      conversationId: "",
      input: "",
    };
  }
  private emit() {
    this.set({ ...this.state });
  }
  private set(state: State) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
