import {
  inheritedExecutionPreferences,
  isExecutionPreferencesReceipt,
  sameExecutionPreferencesIntent,
  validConversationExecutionPreferences,
  validConversationModelId,
  validExecutionPreferences,
  type ConversationExecutionPreferences,
  type ExecutionPreferences,
  type ExecutionPreferencesReceipt,
  type ExecutionPreferencesReceiptReply,
  type SaveExecutionPreferences,
  type EngineConfigurationSummary,
} from "@cwb/runtime-core";
import { randomId } from "../../random-id";
import { errorMessage } from "../../client";
import { IntentStore, knownIntentRejection } from "../../store/intent-store";
export type ExecutionPreferencesOrigin =
  | { readonly kind: "primary"; readonly instanceId: string; readonly label: string }
  | {
      readonly kind: "remote";
      readonly hostId: string;
      readonly instanceId: string;
      readonly label: string;
      readonly primaryInstanceId?: string;
    };
export const executionPreferencesScope = (origin: ExecutionPreferencesOrigin) =>
  JSON.stringify([
    origin.kind,
    origin.kind === "remote" ? (origin.primaryInstanceId ?? null) : null,
    origin.kind === "remote" ? origin.hostId : "primary",
    origin.instanceId,
  ]);
export interface ExecutionPreferencesBridge {
  read(conversationId: string): Promise<ConversationExecutionPreferences>;
  save(input: SaveExecutionPreferences): Promise<ExecutionPreferencesReceipt>;
  receipt(id: string): Promise<ExecutionPreferencesReceiptReply>;
  models?(): Promise<EngineConfigurationSummary[]>;
}
export const agentOptionsKey = (id: string) => `agent:${id}`;
export interface ExecutionPreferencesDraft {
  readonly conversationId: string;
  readonly engine: string;
  readonly current: ConversationExecutionPreferences;
  readonly candidate: ExecutionPreferences;
  readonly baseRevision: number;
  readonly edited: boolean;
  readonly loading: boolean;
  readonly loaded: boolean;
  readonly busy: boolean;
  readonly pending?: SaveExecutionPreferences;
  readonly receipt?: ExecutionPreferencesReceipt;
  readonly status: "applied" | "dirty" | "saving" | "conflict" | "unknown";
  readonly error?: string;
}
interface State {
  connected: boolean;
  drafts: ReadonlyMap<string, ExecutionPreferencesDraft>;
  acceptedAgentRequests: ReadonlySet<string>;
}
/** One immutable execution origin owns its candidates and proofs across every resident pane. */
export class ExecutionPreferencesClient extends IntentStore<State> {
  protected state: State = { connected: false, drafts: new Map(), acceptedAgentRequests: new Set() };
  readonly scope: string;
  readonly origin: ExecutionPreferencesOrigin;
  private epoch = 0;
  private connectionGeneration?: number;
  private reads = new Map<string, number>();
  constructor(
    origin: ExecutionPreferencesOrigin,
    private readonly bridge: ExecutionPreferencesBridge,
  ) {
    super();
    this.origin = Object.freeze({ ...origin });
    this.scope = executionPreferencesScope(this.origin);
  }
  models() {
    return this.bridge.models?.() ?? Promise.resolve([]);
  }
  agentAccepted(id: string) {
    return this.state.acceptedAgentRequests.has(id);
  }
  private put(value: ExecutionPreferencesDraft) {
    this.update({ drafts: new Map(this.state.drafts).set(value.conversationId, value) });
  }
  connect(connected: boolean, generation: number) {
    if (this.state.connected === connected && this.connectionGeneration === generation) return;
    this.epoch++;
    this.connectionGeneration = generation;
    this.update({
      connected,
      drafts: new Map(
        [...this.state.drafts].map(([id, d]) => [
          id,
          {
            ...d,
            busy: false,
            loading: false,
            ...(d.pending ? { status: "unknown" as const, error: "连接已改变，原设置结果待核对；不会重新提交。" } : {}),
          },
        ]),
      ),
    });
  }
  begin(conversationId: string, engine: string, current?: ConversationExecutionPreferences) {
    if (this.state.drafts.has(conversationId)) {
      if (current !== undefined) this.observe(conversationId, current);
      return;
    }
    const loaded = current !== undefined;
    current ??= inheritedExecutionPreferences();
    if (!validConversationExecutionPreferences(current)) throw Error("会话设置返回值无效。");
    this.put({
      conversationId,
      engine,
      current: { ...current },
      candidate: { model: current.model, reasoningEffort: current.reasoningEffort },
      baseRevision: current.revision,
      edited: false,
      loading: false,
      loaded,
      busy: false,
      status: "applied",
    });
  }
  observe(id: string, current: ConversationExecutionPreferences) {
    const d = this.state.drafts.get(id);
    if (
      !d ||
      !validConversationExecutionPreferences(current) ||
      current.revision < d.current.revision ||
      (current.revision === d.current.revision && d.loaded)
    )
      return;
    const preserve = d.edited || !!d.pending;
    this.put({
      ...d,
      current: { ...current },
      loaded: true,
      ...(!preserve
        ? {
            candidate: { model: current.model, reasoningEffort: current.reasoningEffort },
            baseRevision: current.revision,
          }
        : {}),
      ...(d.edited && !d.pending
        ? { status: "conflict" as const, error: "设置已在其他位置改变，请比较当前值与候选。" }
        : {}),
    });
  }
  change(id: string, patch: Partial<ExecutionPreferences>) {
    const d = this.state.drafts.get(id);
    if (!d || d.pending || d.busy) return;
    this.put({
      ...d,
      candidate: { ...d.candidate, ...patch },
      baseRevision: d.edited ? d.baseRevision : d.current.revision,
      edited: true,
      status: "dirty",
      error: undefined,
    });
  }
  useCurrent(id: string) {
    const d = this.state.drafts.get(id);
    if (!d || !d.loaded || d.pending || d.busy) return;
    this.put({
      ...d,
      candidate: { model: d.current.model, reasoningEffort: d.current.reasoningEffort },
      baseRevision: d.current.revision,
      edited: false,
      status: "applied",
      error: undefined,
    });
  }
  blocked(id: string) {
    const d = this.state.drafts.get(id);
    return !!d?.pending || !!d?.busy;
  }
  async refresh(id: string) {
    const d = this.state.drafts.get(id);
    if (!d || !this.state.connected) return;
    const epoch = this.epoch,
      ticket = (this.reads.get(id) ?? 0) + 1;
    this.reads.set(id, ticket);
    this.put({ ...d, loading: true, error: d.pending || d.status === "conflict" ? d.error : undefined });
    try {
      const current = await this.bridge.read(id);
      if (epoch !== this.epoch || this.reads.get(id) !== ticket) return;
      if (!validConversationExecutionPreferences(current)) throw Error("会话设置返回值无效。");
      this.observe(id, current);
    } catch (error) {
      if (epoch === this.epoch && this.reads.get(id) === ticket)
        this.put({ ...this.state.drafts.get(id)!, error: errorMessage(error, "无法读取当前会话设置。") });
    } finally {
      if (epoch === this.epoch && this.reads.get(id) === ticket)
        this.put({ ...this.state.drafts.get(id)!, loading: false });
    }
  }
  private unknown(id: string, input: SaveExecutionPreferences, error: unknown) {
    const current = this.state.drafts.get(id);
    if (current?.pending?.id !== input.id) return;
    this.put({ ...current, busy: false, status: "unknown", error: errorMessage(error, "设置结果待核对；不会重发。") });
  }
  private accept(id: string, input: SaveExecutionPreferences, receipt: ExecutionPreferencesReceiptReply) {
    const d = this.state.drafts.get(id);
    if (d?.pending?.id !== input.id) return;
    if (!isExecutionPreferencesReceipt(receipt) || !sameExecutionPreferencesIntent(input, receipt.intent)) {
      this.unknown(
        id,
        input,
        Error(
          receipt?.state === "not_found"
            ? "未查到原设置回执；不能认定未保存，不会重发。"
            : "回执与原设置意图不符，请核对原记录。",
        ),
      );
      return;
    }
    if ("agentId" in input)
      this.update({ acceptedAgentRequests: new Set(this.state.acceptedAgentRequests).add(input.id) });
    const current = d.current.revision > receipt.applied.revision ? d.current : receipt.applied;
    const superseded = current.revision > receipt.applied.revision;
    this.put({
      ...d,
      current: { ...current },
      candidate: { model: input.model, reasoningEffort: input.reasoningEffort },
      baseRevision: receipt.applied.revision,
      edited: superseded,
      pending: undefined,
      receipt,
      busy: false,
      status: superseded ? "conflict" : "applied",
      error: superseded ? "原请求已保存；当前设置随后又已改变，请比较后决定。" : undefined,
    });
  }
  async apply(id: string, rebase = false) {
    const d = this.state.drafts.get(id);
    if (!d || !this.state.connected || d.pending || d.busy) return;
    if (!d.loaded) {
      this.put({ ...d, error: "请先读取当前会话设置后再应用。" });
      return;
    }
    if (
      !validExecutionPreferences(d.candidate) ||
      (d.candidate.model !== null && !validConversationModelId(d.engine, d.candidate.model)) ||
      (d.engine === "claude" && d.candidate.reasoningEffort !== null)
    ) {
      this.put({ ...d, error: "请输入符合当前引擎格式的完整模型/推理选择。" });
      return;
    }
    if (!rebase && d.baseRevision !== d.current.revision) {
      this.put({ ...d, status: "conflict", error: "当前设置已改变，请明确重置修改或重新应用候选。" });
      return;
    }
    const input: SaveExecutionPreferences = {
      id: randomId(),
      ...(id.startsWith("agent:") ? { agentId: id.slice("agent:".length) } : { conversationId: id }),
      expectedRevision: rebase ? d.current.revision : d.baseRevision,
      ...d.candidate,
    };
    const epoch = this.epoch;
    this.put({ ...d, pending: input, busy: true, status: "saving", error: undefined });
    try {
      const receipt = await this.bridge.save(input);
      if (epoch !== this.epoch) {
        this.unknown(id, input, Error("写入期间连接已改变，保留原意图等待只读核对。"));
        return;
      }
      this.accept(id, input, receipt);
    } catch (error) {
      if (epoch !== this.epoch) {
        this.unknown(id, input, Error("写入期间连接已改变，原结果待核对。"));
        return;
      }
      const current = this.state.drafts.get(id);
      if (current?.pending?.id !== input.id) return;
      if (knownIntentRejection(error)) {
        const conflict = (error as { statusCode: number }).statusCode === 409;
        this.put({
          ...current,
          pending: undefined,
          busy: false,
          status: conflict ? "conflict" : "dirty",
          error: errorMessage(error, "设置未被接受，请检查候选。"),
        });
        if (conflict) await this.refresh(id);
      } else this.unknown(id, input, error);
    }
  }
  async check(id: string) {
    const d = this.state.drafts.get(id);
    if (!d?.pending || d.busy || !this.state.connected) return;
    const input = d.pending,
      epoch = this.epoch;
    this.put({ ...d, busy: true });
    try {
      const receipt = await this.bridge.receipt(input.id);
      if (epoch === this.epoch) this.accept(id, input, receipt);
    } catch (error) {
      if (epoch === this.epoch) this.unknown(id, input, error);
    }
  }
}
/** Bridge lifetime ownership: removing a pane never destroys another origin's pending proof. */
export class ExecutionPreferencesRegistry extends IntentStore<{ revision: number }> {
  protected state = { revision: 0 };
  private clients = new Map<string, ExecutionPreferencesClient>();
  get(
    origin: ExecutionPreferencesOrigin,
    create: () => ExecutionPreferencesBridge,
    initialize?: (client: ExecutionPreferencesClient) => void,
  ) {
    const key = executionPreferencesScope(origin);
    let client = this.clients.get(key);
    if (!client) {
      client = new ExecutionPreferencesClient(origin, create());
      initialize?.(client);
      this.clients.set(key, client);
      client.subscribe(() => this.update({ revision: this.state.revision + 1 }));
    }
    return client;
  }
  all() {
    return [...this.clients.values()];
  }
}
