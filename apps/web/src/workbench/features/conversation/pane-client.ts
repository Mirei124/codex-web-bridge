import { messageWithReferences, type PathReference } from "../path-references/paths";
import type { DesktopBridge, RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { StoredExecution, StoredSteering } from "@cwb/runtime-core";
import { IntentStore } from "../../store/intent-store";
import { randomId } from "../../random-id";
import { errorMessage } from "../../client";
import type { ExecutionPreferencesOrigin } from "../execution-preferences/client";
export type PaneSend = Parameters<DesktopBridge["sendMessage"]>[0];
export type PaneSteer = Parameters<DesktopBridge["steerMessage"]>[0];
export type PaneIntent =
  | { readonly kind: "send"; readonly request: PaneSend; readonly draftRevision: number }
  | { readonly kind: "steer"; readonly request: PaneSteer; readonly draftRevision: number };
export interface PaneDraft {
  text: string;
  references?: readonly PathReference[];
  revision: number;
}
export interface PaneTransport {
  send(input: PaneSend): Promise<StoredExecution>;
  steer(input: PaneSteer): Promise<StoredSteering>;
  snapshot(): Promise<RuntimeSnapshot>;
}
interface PaneState {
  connected: boolean;
  busy: boolean;
  pending?: PaneIntent;
  released: readonly PaneIntent[];
  error?: string;
}
/** Only an explicit local pre-dispatch classification proves a request was not sent.
 * HTTP 409 and arbitrary post-dispatch 4xx are never an automatic unlock.
 */
export const panePreDispatchRejection = (error: unknown) =>
  !!error &&
  typeof error === "object" &&
  "beforeDispatch" in error &&
  error.beforeDispatch === true &&
  "statusCode" in error &&
  error.statusCode === 400;
/** One immutable source/conversation owns the lock even when every view is closed. */
export class ConversationPaneClient extends IntentStore<PaneState> {
  protected state: PaneState = { connected: false, busy: false, released: [] };
  private epoch = 0;
  private connectionGeneration?: number;
  readonly origin: ExecutionPreferencesOrigin;
  constructor(
    origin: ExecutionPreferencesOrigin,
    readonly conversationId: string,
    readonly agentId: string,
    private readonly transport: PaneTransport,
    private readonly draft: { read(): PaneDraft; clear(revision: number): boolean },
  ) {
    super();
    this.origin = Object.freeze({ ...origin });
  }
  connect(connected: boolean, generation: number) {
    if (connected === this.state.connected && generation === this.connectionGeneration) return;
    this.epoch++;
    this.connectionGeneration = generation;
    this.update({
      connected,
      busy: false,
      ...(this.state.pending ? { error: "执行来源或连接已变化，原消息结果待核对；不会重新提交。" } : {}),
    });
  }
  private executionMatches(value: StoredExecution, intent: Extract<PaneIntent, { kind: "send" }>) {
    return (
      value.id === intent.request.id && value.conversationId === this.conversationId && value.agentId === this.agentId
    );
  }
  private steeringMatches(value: StoredSteering, intent: Extract<PaneIntent, { kind: "steer" }>) {
    const r = intent.request;
    return (
      value.id === r.id &&
      value.conversationId === this.conversationId &&
      value.executionId === r.executionId &&
      value.attempt === r.attempt &&
      value.nativeTurnId === r.nativeTurnId
    );
  }
  private accept(intent: PaneIntent, result: StoredExecution | StoredSteering, readback = false) {
    // RuntimeService.submit rejects an existing execution ID; steer validates its full
    // identity/input before returning an existing record. An unchanged-epoch direct ACK
    // is therefore tied to this POST even if public text was redacted. A separate
    // snapshot read has no such transaction binding and needs original-text evidence.
    const matches =
      intent.kind === "send"
        ? this.executionMatches(result as StoredExecution, intent)
        : this.steeringMatches(result as StoredSteering, intent);
    if (!matches || (readback && result.input !== intent.request.input)) {
      this.update({ busy: false, error: "读取记录无法证明原消息意图，可能包含脱敏内容；保留待核对，不会重新提交。" });
      return;
    }
    if (intent.kind === "steer") {
      const steering = result as StoredSteering;
      if (steering.state !== "accepted" && steering.state !== "rejected") {
        this.update({ busy: false, error: "追加结果仍未确认，请核对原记录。" });
        return;
      }
      if (steering.state === "rejected") {
        this.update({ busy: false, pending: undefined, error: steering.error ?? "引擎未接受追加，原草稿保留。" });
        return;
      }
    }
    this.draft.clear(intent.draftRevision);
    this.update({ busy: false, pending: undefined, error: undefined });
  }
  async submit(kind: "send" | "steer", target?: Pick<PaneSteer, "executionId" | "attempt" | "nativeTurnId">) {
    if (!this.state.connected || this.state.busy || this.state.pending) return;
    const draft = this.draft.read();
    const input = messageWithReferences(draft.text, draft.references);
    if (!input.trim()) return;
    if (input.length > 1_000_000 || (kind === "steer" && !target)) {
      this.update({ error: "消息或追加目标无效，尚未提交。" });
      return;
    }
    const base = { id: randomId(), conversationId: this.conversationId, input };
    const intent: PaneIntent =
      kind === "send"
        ? { kind, request: base, draftRevision: draft.revision }
        : { kind, request: { ...base, ...target! }, draftRevision: draft.revision };
    const epoch = this.epoch;
    this.update({ pending: intent, busy: true, error: undefined });
    try {
      const result =
        intent.kind === "send" ? await this.transport.send(intent.request) : await this.transport.steer(intent.request);
      if (epoch === this.epoch && this.state.pending === intent) this.accept(intent, result);
    } catch (error) {
      if (epoch !== this.epoch || this.state.pending !== intent) return;
      this.update({
        busy: false,
        ...(panePreDispatchRejection(error) ? { pending: undefined } : {}),
        error: errorMessage(error, "消息结果待核对；不会自动重新发送。"),
      });
    }
  }
  async check() {
    const intent = this.state.pending;
    if (!intent || !this.state.connected || this.state.busy) return;
    const epoch = this.epoch;
    this.update({ busy: true });
    try {
      const snapshot = await this.transport.snapshot();
      if (epoch !== this.epoch || this.state.pending !== intent) return;
      const conversation = snapshot.conversations.find((c) => c.id === this.conversationId);
      if (!conversation || conversation.agentId !== this.agentId || conversation.purpose) {
        this.update({ busy: false, error: "当前来源无法核对原普通会话，保留原意图。" });
        return;
      }
      const result =
        intent.kind === "send"
          ? snapshot.executions.find((e) => e.id === intent.request.id)
          : snapshot.steering.find((s) => s.id === intent.request.id);
      if (result) this.accept(intent, result, true);
      else this.update({ busy: false, error: "尚未读到原消息记录，不表示未提交；不会重新发送。" });
    } catch (error) {
      if (epoch === this.epoch && this.state.pending === intent)
        this.update({ busy: false, error: errorMessage(error, "无法核对原消息。") });
    }
  }
  /** Explicit user abandonment releases only this UI lock; it does not undo or replay a task. */
  continueWithoutReplay() {
    if (!this.state.pending || this.state.busy) return;
    const intent = this.state.pending;
    this.draft.clear(intent.draftRevision);
    this.update({ pending: undefined, error: undefined, released: [...this.state.released, intent] });
  }
}
