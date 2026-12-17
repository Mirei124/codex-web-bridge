import type { DesktopBridge, DesktopState } from "@cwb/desktop-contracts";
import type {
  AgentSetupInput,
  AgentSetupIdentity,
  SkillResourceSummary,
  McpResourceSummary,
  AgentSetupReceipt,
  EngineAvailability,
  EngineConfigurationSummary,
  WorkbenchPreferences,
} from "@cwb/runtime-core";
import { randomId } from "../../random-id";
import { errorMessage } from "../../client";
import { knownRejection } from "../engine-configurations/client";
interface Attempt {
  intent: AgentSetupInput;
  receipt?: Extract<AgentSetupReceipt, { state: "accepted" }>;
  error?: string;
  busy: boolean;
}
interface State {
  id: string;
  agentId: string;
  name: string;
  nameEdited: boolean;
  initialPrompt: string;
  initialMemory: string;
  avatar?: string;
  resourceIds: string[];
  resources?: (SkillResourceSummary | McpResourceSummary)[];
  resourcesLoading?: boolean;
  resourcesError?: boolean;
  engine: "codex" | "claude" | "";
  configurationId?: string | null;
  setDefault?: boolean;
  profiles: EngineConfigurationSummary[];
  preferences?: WorkbenchPreferences;
  loading: boolean;
  busy: boolean;
  pending?: AgentSetupInput;
  receipt?: Extract<AgentSetupReceipt, { state: "accepted" }>;
  error?: string;
  abandoned: ReadonlyMap<string, Attempt>;
}
const fresh = (): State => ({
  id: randomId(),
  agentId: randomId(),
  name: "",
  nameEdited: false,
  initialPrompt: "",
  initialMemory: "",
  resourceIds: [],
  engine: "",
  profiles: [],
  loading: false,
  busy: false,
  abandoned: new Map(),
});
const defaultName = (engine: State["engine"]) =>
  engine === "claude" ? "Claude 助理" : engine === "codex" ? "Codex 助理" : "";
export class AgentSetupClient {
  private state: State = fresh();
  private listeners = new Set<() => void>();
  private generation = 0;
  private reads = 0;
  private isFirst?: boolean;
  private instance?: string;
  private ready = false;
  private available: readonly EngineAvailability[] = [];
  constructor(
    readonly bridge: Pick<
      DesktopBridge,
      | "setupAgent"
      | "agentSetupReceipt"
      | "engineConfigurations"
      | "workbenchPreferences"
      | "state"
      | "onState"
      | "skillResources"
      | "mcpResources"
    >,
  ) {}
  getState = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private set(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  connect(value: DesktopState) {
    if (value.instanceId && value.instanceId !== this.instance) {
      const replacing = this.instance !== undefined;
      this.instance = value.instanceId;
      this.generation++;
      this.reads++;
      if (replacing) this.state = fresh();
      this.set({});
      this.engines(this.available);
    }
    this.ready = value.status === "ready" && !!value.instanceId;
  }
  start() {
    let active = true;
    const dispose = this.bridge.onState((value) => {
      const wasReady = this.ready;
      const previousInstance = this.instance;
      this.connect(value);
      if (this.ready && (!wasReady || previousInstance !== this.instance)) void this.load();
    });
    void this.bridge.state().then(
      (value) => {
        if (active) {
          this.connect(value);
          if (this.ready) void this.load();
        }
      },
      (error) => {
        if (active) this.set({ error: errorMessage(error, "无法读取主 Server 状态") });
      },
    );
    return () => {
      active = false;
      dispose();
    };
  }
  engines(values: readonly EngineAvailability[]) {
    this.available = values;
    if (!this.state.engine && !this.state.pending && !this.state.receipt) {
      const engine = (["codex", "claude"] as const).find((id) =>
        values.some((value) => value.id === id && value.available),
      );
      if (engine) this.change({ engine });
    }
  }
  firstAgent(value: boolean | undefined) {
    this.isFirst = value;
  }
  async loadResources() {
    if (this.state.resourcesLoading) return;
    const generation = this.generation;
    const current = () => generation === this.generation;
    this.set({ resourcesLoading: true, resourcesError: false });
    try {
      const [skills, mcp] = await Promise.all([this.bridge.skillResources(), this.bridge.mcpResources()]);
      if (current()) this.set({ resourcesLoading: false, resources: [...skills, ...mcp] });
    } catch {
      if (current()) this.set({ resourcesLoading: false, resourcesError: true });
    }
  }
  change(
    patch: Partial<
      Pick<
        State,
        | "name"
        | "avatar"
        | "engine"
        | "configurationId"
        | "setDefault"
        | "initialPrompt"
        | "initialMemory"
        | "resourceIds"
      >
    >,
  ) {
    if (this.state.busy || this.state.pending || this.state.receipt) return;
    const engine = patch.engine ?? this.state.engine;
    this.set({
      ...(patch.engine && !this.state.nameEdited ? { name: defaultName(engine) } : {}),
      ...patch,
      ...(patch.name !== undefined ? { nameEdited: true } : {}),
      ...(patch.engine !== undefined
        ? { configurationId: this.state.profiles.find((profile) => profile.engine === engine)?.id }
        : {}),
    });
  }
  async load() {
    if (!this.ready) return;
    const generation = this.generation,
      read = ++this.reads;
    this.set({ loading: true });
    try {
      const [profiles, data] = await Promise.all([
        this.bridge.engineConfigurations(),
        this.bridge.workbenchPreferences(),
      ]);
      if (generation !== this.generation || read !== this.reads) return;
      this.set({
        profiles,
        preferences: data.preferences,
        loading: false,
        ...(this.state.configurationId === undefined
          ? { configurationId: profiles.find((profile) => profile.engine === this.state.engine)?.id }
          : {}),
        ...(this.state.setDefault === undefined
          ? { setDefault: this.isFirst === undefined && !data.preferences.defaultAgentId }
          : {}),
      });
    } catch (error) {
      if (generation === this.generation && read === this.reads)
        this.set({ loading: false, error: errorMessage(error, "无法读取引擎配置和默认设置，请重新读取") });
    }
  }
  private accept(receipt: AgentSetupReceipt, intent: AgentSetupInput, archived = false) {
    const fields: Array<keyof AgentSetupIdentity> = [
      "id",
      "agentId",
      "engine",
      "name",
      "avatar",
      "configurationId",
      "setDefault",
      "expectedPreferencesRevision",
    ];
    const error =
      receipt.state !== "accepted"
        ? "尚未查到原创建回执，不能认定未提交；不会重发。"
        : fields.some((field) => receipt.intent[field] !== intent[field]) ||
            JSON.stringify(receipt.intent.resourceIds ?? []) !== JSON.stringify(intent.resourceIds ?? [])
          ? "回执不匹配原创建意图，请核对；不会重发。"
          : undefined;
    if (archived) {
      this.set({
        abandoned: new Map(this.state.abandoned).set(intent.id, {
          intent,
          busy: false,
          ...(error ? { error } : { receipt: receipt as Extract<AgentSetupReceipt, { state: "accepted" }> }),
        }),
      });
      return;
    }
    if (error) {
      this.set({ busy: false, error });
      return;
    }
    this.set({
      busy: false,
      pending: undefined,
      receipt: receipt as Extract<AgentSetupReceipt, { state: "accepted" }>,
      ...((receipt as Extract<AgentSetupReceipt, { state: "accepted" }>).preferences
        ? { preferences: (receipt as Extract<AgentSetupReceipt, { state: "accepted" }>).preferences }
        : {}),
      error: undefined,
    });
  }
  async submit() {
    if (
      !this.ready ||
      this.state.busy ||
      this.state.loading ||
      this.state.pending ||
      this.state.receipt ||
      !this.state.preferences ||
      !this.state.name.trim() ||
      !this.state.engine
    )
      return;
    const setDefault = this.isFirst === true || !!this.state.setDefault;
    const intent: AgentSetupInput = {
      id: this.state.id,
      agentId: this.state.agentId,
      name: this.state.name.trim(),
      ...(this.state.avatar ? { avatar: this.state.avatar } : {}),
      engine: this.state.engine,
      configurationId: this.state.configurationId ?? null,
      setDefault,
      ...(this.state.initialPrompt ? { initialPrompt: this.state.initialPrompt } : {}),
      ...(this.state.initialMemory ? { initialMemory: this.state.initialMemory } : {}),
      ...(this.state.resourceIds.length ? { resourceIds: this.state.resourceIds } : {}),
      ...(setDefault ? { expectedPreferencesRevision: this.state.preferences.revision } : {}),
    };
    const generation = this.generation;
    this.set({ busy: true, pending: intent, error: undefined });
    try {
      const receipt = await this.bridge.setupAgent(intent);
      if (generation === this.generation) this.accept(receipt, intent);
    } catch (error) {
      if (generation !== this.generation) return;
      const rejected = knownRejection(error);
      this.set({
        ...(rejected ? { id: randomId() } : {}),
        busy: false,
        pending: rejected ? undefined : intent,
        error: errorMessage(error, "创建结果未知，请只读核对原请求，不会重发。"),
      });
    }
  }
  async check(id?: string) {
    const archived = id ? this.state.abandoned.get(id) : undefined,
      intent = archived?.intent ?? this.state.pending;
    if (!this.ready || !intent || (id ? archived?.busy : this.state.busy)) return;
    const generation = this.generation;
    if (id) this.set({ abandoned: new Map(this.state.abandoned).set(id, { ...archived!, busy: true }) });
    else this.set({ busy: true });
    try {
      const receipt = await this.bridge.agentSetupReceipt(intent.id);
      if (generation === this.generation) this.accept(receipt, intent, !!id);
    } catch (error) {
      if (generation !== this.generation) return;
      const message = errorMessage(error, "无法核对原创建；保持原意图，不会重发。");
      if (id)
        this.set({ abandoned: new Map(this.state.abandoned).set(id, { ...archived!, busy: false, error: message }) });
      else this.set({ busy: false, error: message });
    }
  }
  abandon() {
    if (!this.state.pending || this.state.busy) return;
    const abandoned = new Map(this.state.abandoned).set(this.state.pending.id, {
      intent: this.state.pending,
      busy: false,
    });
    const { engine, profiles, preferences, setDefault, configurationId } = this.state;
    this.state = {
      ...fresh(),
      name: defaultName(engine),
      engine,
      profiles,
      preferences,
      setDefault,
      configurationId,
      abandoned,
    };
    this.set({});
  }
  newDraft() {
    if (!this.state.receipt) return;
    const { profiles, preferences, engine, configurationId, abandoned } = this.state;
    this.state = {
      ...fresh(),
      name: defaultName(engine),
      profiles,
      preferences,
      engine,
      configurationId,
      setDefault: false,
      abandoned,
    };
    this.set({});
  }
}
