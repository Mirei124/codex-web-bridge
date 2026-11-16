import type { DesktopBridge, DesktopState } from "@cwb/desktop-contracts";
import type {
  Conversation,
  ConversationStartInput,
  ConversationStartReceipt,
  Project,
  WorkbenchPreferences,
} from "@cwb/runtime-core";
import { randomId } from "../../random-id";
import { errorMessage } from "../../client";
import { knownRejection } from "../engine-configurations/client";
export interface QuickDraft {
  key: string;
  originKey?: string;
  id: string;
  conversationId: string;
  executionId: string;
  agentId: string;
  projectId?: string;
  cwd?: string;
  defaultCwd: string;
  preferencesRevision: number;
  text: string;
  busy: boolean;
  picking: boolean;
  pending?: ConversationStartInput;
  receipt?: Extract<ConversationStartReceipt, { state: "accepted" }>;
  error?: string;
}
interface State {
  drafts: ReadonlyMap<string, QuickDraft>;
  messages: ReadonlyMap<string, string>;
}
export class QuickConversationClient {
  private state: State = { drafts: new Map(), messages: new Map() };
  private listeners = new Set<() => void>();
  private instance?: string;
  private generation = 0;
  private ready = false;
  constructor(
    readonly bridge: Pick<
      DesktopBridge,
      "startConversation" | "conversationStartReceipt" | "chooseDirectory" | "agentEngineConfiguration"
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
  private put(draft: QuickDraft) {
    this.set({ drafts: new Map(this.state.drafts).set(draft.key, draft) });
  }
  connect(state: DesktopState) {
    if (state.instanceId && state.instanceId !== this.instance) {
      this.instance = state.instanceId;
      this.generation++;
      this.set({ drafts: new Map(), messages: new Map() });
    }
    this.ready = state.status === "ready" && !!state.instanceId;
  }
  begin(key: string, agentId: string, defaults: WorkbenchPreferences, project?: Project) {
    const existing = this.state.drafts.get(key);
    if (existing && !existing.receipt) return key;
    this.put({
      key,
      id: randomId(),
      conversationId: randomId(),
      executionId: randomId(),
      agentId,
      projectId: project?.id,
      defaultCwd: project?.cwd ?? defaults.defaultCwd,
      preferencesRevision: defaults.revision,
      text: "",
      busy: false,
      picking: false,
    });
    return key;
  }
  change(key: string, patch: Partial<Pick<QuickDraft, "text" | "agentId">>) {
    const d = this.state.drafts.get(key);
    if (!d) return;
    if (patch.agentId !== undefined && (d.busy || d.pending)) return;
    this.put({ ...d, ...patch });
  }
  defaults(key: string, value: WorkbenchPreferences) {
    const d = this.state.drafts.get(key);
    if (!d || d.busy || d.pending || d.projectId) return;
    this.put({ ...d, cwd: undefined, defaultCwd: value.defaultCwd, preferencesRevision: value.revision });
  }
  setMessage(conversationId: string, text: string) {
    this.set({ messages: new Map(this.state.messages).set(conversationId, text) });
  }
  private accept(key: string, receipt: ConversationStartReceipt) {
    const d = this.state.drafts.get(key);
    if (!d?.pending) return;
    if (receipt.state !== "accepted") {
      this.put({ ...d, busy: false, error: "尚未查到原首消息回执；不能据此认定未提交，不会重发。" });
      return;
    }
    const expected = d.pending;
    const fields: Array<keyof ConversationStartInput> = [
      "id",
      "conversationId",
      "executionId",
      "agentId",
      "projectId",
      "cwd",
      "preferencesRevision",
      "input",
    ];
    if (fields.some((field) => expected[field] !== receipt.intent[field])) {
      this.put({ ...d, busy: false, error: "回执与原首消息意图不符，请核对原记录；不会重发。" });
      return;
    }
    const text = d.text === expected.input ? "" : d.text;
    this.set({ messages: new Map(this.state.messages).set(receipt.conversation.id, text) });
    this.put({ ...d, text, busy: false, pending: undefined, receipt, error: undefined });
  }
  abandon(key: string) {
    const d = this.state.drafts.get(key);
    if (!d?.pending || d.busy) return;
    const archived = { ...d, key: `abandoned:${d.id}`, originKey: key };
    const next = {
      ...d,
      id: randomId(),
      conversationId: randomId(),
      executionId: randomId(),
      pending: undefined,
      receipt: undefined,
      error: undefined,
      text: d.text === d.pending.input ? "" : d.text,
    };
    this.set({ drafts: new Map(this.state.drafts).set(archived.key, archived).set(key, next) });
  }
  async submit(key: string) {
    const d = this.state.drafts.get(key);
    if (!this.ready || !d || d.busy || d.picking || d.pending || d.receipt || !d.text.trim() || !d.agentId) return;
    const input: ConversationStartInput = {
      id: d.id,
      conversationId: d.conversationId,
      executionId: d.executionId,
      agentId: d.agentId,
      input: d.text,
      ...(d.projectId ? { projectId: d.projectId } : {}),
      ...(d.cwd ? { cwd: d.cwd } : d.projectId ? {} : { preferencesRevision: d.preferencesRevision }),
    };
    const generation = this.generation;
    this.put({ ...d, pending: input, busy: true, error: undefined });
    try {
      const receipt = await this.bridge.startConversation(input);
      if (generation === this.generation) this.accept(key, receipt);
    } catch (error) {
      if (generation !== this.generation) return;
      const current = this.state.drafts.get(key)!;
      this.put({
        ...current,
        busy: false,
        pending: knownRejection(error) ? undefined : input,
        error: errorMessage(error, "首消息提交结果未知，请只读核对原请求，不会自动重发。"),
      });
    }
  }
  async check(key: string) {
    const d = this.state.drafts.get(key);
    if (!this.ready || !d?.pending || d.busy) return;
    const generation = this.generation;
    this.put({ ...d, busy: true });
    try {
      const receipt = await this.bridge.conversationStartReceipt(d.pending.id);
      if (generation === this.generation) this.accept(key, receipt);
    } catch (error) {
      if (generation !== this.generation) return;
      const current = this.state.drafts.get(key)!;
      this.put({ ...current, busy: false, error: errorMessage(error, "无法核对原首消息；保持锁定，不会重发。") });
    }
  }
  async chooseDirectory(key: string) {
    const d = this.state.drafts.get(key);
    if (!this.ready || !d || d.busy || d.pending || d.picking) return;
    const generation = this.generation;
    this.put({ ...d, picking: true });
    try {
      const cwd = await this.bridge.chooseDirectory();
      if (generation !== this.generation) return;
      const current = this.state.drafts.get(key)!;
      this.put({ ...current, picking: false, ...(cwd ? { cwd } : {}) });
    } catch (error) {
      if (generation !== this.generation) return;
      const current = this.state.drafts.get(key)!;
      this.put({ ...current, picking: false, error: errorMessage(error, "无法选择工作目录") });
    }
  }
}
export type QuickCreated = (conversation: Conversation) => void;
