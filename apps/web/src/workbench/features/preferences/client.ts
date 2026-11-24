import type { DesktopBridge, DesktopState } from "@cwb/desktop-contracts";
import type { WorkbenchPreferences, WorkbenchPreferencesUpdate, NativeConfigurationDefaults } from "@cwb/runtime-core";
import { errorMessage } from "../../client";
import {
  IntentStore,
  canFinishUnknown,
  casRevision,
  intentBlocked,
  knownIntentRejection,
} from "../../store/intent-store";
type Draft = Omit<WorkbenchPreferences, "revision">;
interface State {
  instanceId?: string;
  value?: WorkbenchPreferences;
  baseline?: WorkbenchPreferences;
  draft?: Draft;
  nativeDefaults?: NativeConfigurationDefaults;
  submitted?: WorkbenchPreferencesUpdate;
  busy: boolean;
  loading: boolean;
  error?: string;
  readError?: string;
  unknown: boolean;
  checked: boolean;
}
const draftOf = ({ defaultAgentId, defaultCwd, onboardingHandled }: WorkbenchPreferences): Draft => ({
  defaultAgentId,
  defaultCwd,
  onboardingHandled,
});
/** Preferences and original uncertain writes survive page navigation, scoped to one Server instance. */
export class PreferencesClient extends IntentStore<State> {
  protected state: State = { busy: false, loading: false, unknown: false, checked: false };
  private instance?: string;
  private generation = 0;
  private reads = 0;
  private edits = 0;
  private ready = false;
  constructor(
    readonly bridge: Pick<DesktopBridge, "workbenchPreferences" | "saveWorkbenchPreferences" | "chooseDirectory">,
  ) {
    super();
  }
  connect(state: DesktopState) {
    const next = state.instanceId;
    if (next && next !== this.instance) {
      this.instance = next;
      this.generation++;
      this.reads++;
      this.edits++;
      this.state = { instanceId: next, busy: false, loading: false, unknown: false, checked: false };
      this.update({});
    }
    const wasReady = this.ready;
    this.ready = state.status === "ready" && !!next;
    if (this.ready && (!wasReady || !this.state.value)) void this.refresh();
  }
  change(patch: Partial<Draft>) {
    if (!this.state.draft) return;
    this.edits++;
    this.update({ draft: { ...this.state.draft, ...patch } });
  }
  async refresh() {
    if (!this.ready) return;
    const generation = this.generation,
      read = ++this.reads,
      edits = this.edits;
    this.update({ loading: true, checked: false });
    try {
      const value = await this.bridge.workbenchPreferences();
      if (generation !== this.generation || read !== this.reads) return;
      const clean =
        !this.state.draft ||
        JSON.stringify(this.state.draft) === JSON.stringify(this.state.baseline && draftOf(this.state.baseline));
      this.update({
        value: value.preferences,
        nativeDefaults: value.nativeDefaults,
        loading: false,
        checked: !!this.state.unknown,
        ...(!this.state.submitted && clean && edits === this.edits
          ? { baseline: value.preferences, draft: draftOf(value.preferences) }
          : {}),
        readError: undefined,
      });
      return value.preferences;
    } catch (error) {
      if (generation === this.generation && read === this.reads)
        this.update({ loading: false, readError: errorMessage(error, "无法读取工作台默认设置") });
    }
  }
  /** Return only this completed read; retained values are not proof a refresh succeeded. */
  async readDefaults() {
    const value = await this.refresh();
    if (!value) throw Error(this.state.readError ?? "默认目录读取未完成，请重试。");
    return value;
  }
  async save(patch?: Partial<Draft>, savedDefaults = false) {
    if (!this.ready || intentBlocked(this.state.busy, this.state.unknown) || !this.state.baseline || !this.state.draft)
      return;
    if (patch) this.change(patch);
    const input = {
      ...(savedDefaults ? draftOf(this.state.baseline) : this.state.draft),
      ...patch,
      ...casRevision(this.state.baseline.revision),
    };
    const generation = this.generation,
      edits = this.edits;
    this.reads++;
    this.update({ busy: true, submitted: input, error: undefined, checked: false });
    try {
      const saved = await this.bridge.saveWorkbenchPreferences(input);
      if (generation !== this.generation) return;
      this.reads++;
      this.update({
        busy: false,
        submitted: undefined,
        value: saved,
        baseline: saved,
        ...(edits === this.edits && !savedDefaults ? { draft: draftOf(saved) } : {}),
      });
    } catch (error) {
      if (generation !== this.generation) return;
      this.reads++;
      const unknown = !knownIntentRejection(error);
      this.update({
        busy: false,
        unknown,
        submitted: unknown ? input : undefined,
        error: errorMessage(
          error,
          unknown
            ? "默认设置保存结果未知，请只读核对后结束本次编辑；不会自动重发。"
            : "默认设置未保存，请读取并比较最新设置。",
        ),
      });
    }
  }
  useLatest() {
    if (intentBlocked(this.state.busy, this.state.unknown) || !this.state.value) return;
    this.reads++;
    this.edits++;
    this.update({ baseline: this.state.value, draft: draftOf(this.state.value), error: undefined, loading: false });
  }
  finishUnknown() {
    // Preferences have no request identity/receipt: only an explicit completed read unlocks the editor.
    if (!canFinishUnknown(this.state.unknown, this.state.checked, false, this.state.loading) || !this.state.value)
      return;
    this.reads++;
    this.update({ unknown: false, submitted: undefined, baseline: this.state.value, error: undefined, checked: false });
  }
  async chooseDirectory() {
    if (!this.ready || intentBlocked(this.state.busy, this.state.unknown)) return;
    const generation = this.generation;
    try {
      const cwd = await this.bridge.chooseDirectory();
      if (generation === this.generation && cwd) this.change({ defaultCwd: cwd });
    } catch (error) {
      if (generation === this.generation) this.update({ error: errorMessage(error, "无法选择默认工作目录") });
    }
  }
}
