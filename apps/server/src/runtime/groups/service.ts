import { randomUUID } from "node:crypto";
import type { CreateGroupInput, Group, GroupDelivery, GroupMember, GroupSnapshot } from "@cwb/runtime-core";
import type { RemoteHostService } from "../remotes/service.js";
import { RemoteGroupCoordinator } from "./remote.js";
import type { RemoteGroupMemberInput } from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { EngineConfigurationError } from "../engine-configuration/types.js";
import { RuntimeServiceError } from "../service-errors.js";

interface Options {
  readonly store: RuntimeStorage;
  readonly enabled?: boolean;
  readonly remotes: RemoteHostService;
  readonly fault: (error: unknown) => void;
  readonly assertWritable: () => void;
  readonly write: <T>(operation: () => T) => T;
  readonly create: (input: CreateGroupInput, group: Group, members: readonly GroupMember[]) => void;
  readonly admit: (delivery: GroupDelivery) => boolean;
}
/** Durable group messages are inputs, not background memory or an observer-owned event log. */
export class GroupService {
  private sealed = false;
  private timer?: ReturnType<typeof setTimeout>;
  private ticking = false;
  private error?: string;
  private readonly remote: RemoteGroupCoordinator;
  constructor(private readonly options: Options) {
    this.remote = new RemoteGroupCoordinator(options);
  }
  addRemote(groupId: string, input: RemoteGroupMemberInput) {
    this.assertWritable();
    return this.remote.add(groupId, input);
  }
  reconcileRemote(groupId: string, memberId: string) {
    this.assertWritable();
    const member = this.options.store.groups.member(memberId);
    if (!member || member.groupId !== groupId) throw new RuntimeServiceError("群成员不存在。", 404);
    return this.remote.reconcile(member);
  }
  list() {
    return this.options.store.groups.groups();
  }
  snapshot(id: string): GroupSnapshot {
    const group = this.needGroup(id),
      ledger = this.options.store.groups;
    return {
      error: this.error,
      group,
      members: ledger.members(id),
      messages: ledger.messages(id),
      deliveries: ledger.deliveries(id),
      capabilities: { localMentions: true, automaticRouting: true, crossDevice: true, memberTools: true },
    };
  }
  create(input: CreateGroupInput): GroupSnapshot {
    this.assertWritable();
    const ledger = this.options.store.groups,
      existing = ledger.group(input.id);
    if (existing) {
      const members = ledger.members(input.id);
      if (
        existing.name !== input.name ||
        members.length !== input.members.length ||
        input.members.some((m, i) => {
          const old = members[i],
            conversation = this.options.store.conversations().find((c) => c.id === old?.conversationId);
          return (
            !old ||
            old.id !== m.id ||
            old.agentId !== m.agentId ||
            old.conversationId !== m.conversationId ||
            conversation?.cwd !== m.cwd
          );
        })
      )
        throw new RuntimeServiceError("群创建身份已存在但内容不同。", 409);
      return this.snapshot(input.id);
    }
    const group: Group = { id: input.id, name: input.name, revision: 1, paused: false, mode: "mentions" };
    const members = input.members.map((m) => ({
      id: m.id,
      groupId: group.id,
      agentId: m.agentId,
      conversationId: m.conversationId,
      completedThrough: 0,
    }));
    this.options.create(input, group, members);
    return this.snapshot(group.id);
  }
  async pause(id: string, expectedRevision: number, paused: boolean): Promise<Group> {
    this.assertWritable();
    const group = this.needGroup(id);
    if (group.revision !== expectedRevision) throw new RuntimeServiceError("群配置已变化，请重新读取。", 409);
    const value = this.options.write(() => this.options.store.groups.pause(id, expectedRevision, paused));
    if (!paused) this.wake();
    if (paused) await this.remote.wait(id);
    return value;
  }
  configureRouting(id: string, expectedRevision: number, mode: "mentions" | "assistant", assistantMemberId?: string) {
    this.assertWritable();
    const group = this.needGroup(id),
      ledger = this.options.store.groups;
    if (group.revision !== expectedRevision) throw new RuntimeServiceError("群配置已变化，请重新读取。", 409);
    if (
      (mode !== "mentions" && mode !== "assistant") ||
      (mode === "assistant" && !ledger.members(id).some((member) => member.id === assistantMemberId)) ||
      (mode === "mentions" && assistantMemberId !== undefined)
    )
      throw new RuntimeServiceError("助理模式必须选择本群成员，仅@模式不设置助理。", 400);
    return this.options.write(() => ledger.configureRouting(id, expectedRevision, mode, assistantMemberId));
  }
  continue(id: string, expectedRevision: number): Group {
    this.assertWritable();
    const group = this.needGroup(id);
    if (group.revision !== expectedRevision) throw new RuntimeServiceError("群配置已变化，请重新读取。", 409);
    const value = this.options.write(() => this.options.store.groups.continue(id, expectedRevision));
    this.wake();
    return value;
  }
  post(groupId: string, input: { id: string; text: string; mentions: readonly string[] }) {
    this.assertWritable();
    this.needGroup(groupId);
    const ledger = this.options.store.groups,
      members = ledger.members(groupId);
    if (
      new Set(input.mentions).size !== input.mentions.length ||
      input.mentions.some((id) => !members.some((m) => m.id === id))
    )
      throw new RuntimeServiceError("@ 成员不属于本群或重复。", 400);
    const old = ledger.message(input.id);
    if (old) {
      if (
        old.groupId !== groupId ||
        old.author !== "user" ||
        old.text !== input.text ||
        JSON.stringify(old.mentions) !== JSON.stringify(input.mentions)
      )
        throw new RuntimeServiceError("消息身份已存在但内容不同。", 409);
      return old;
    }
    const group = this.needGroup(groupId),
      router = input.mentions.length === 0 && group.mode === "assistant" ? group.assistantMemberId : undefined;
    const deliveries = (router ? [router] : input.mentions).map((memberId) => ({
      id: randomUUID(),
      groupId,
      memberId,
      triggerMessageId: input.id,
      executionId: randomUUID(),
      state: "pending" as const,
      source: router ? ("assistant-router" as const) : ("user-mention" as const),
      purpose: router ? ("router" as const) : ("reply" as const),
    }));
    const message = this.options.write(() =>
      ledger.post(
        {
          ...input,
          groupId,
          author: "user",
          routing: { mode: group.mode, ...(router ? { assistantMemberId: router } : {}) },
          createdAt: new Date().toISOString(),
        },
        deliveries,
        true,
      ),
    );
    this.wake();
    return message;
  }
  /** Bootstrap invokes only after API is listening. Polling reads persisted execution state. */
  start() {
    this.assertWritable();
    this.tick();
    this.arm();
  }
  seal(): Promise<void> {
    this.sealed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    return this.remote.seal();
  }
  private arm() {
    if (this.sealed || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      try {
        this.tick();
        this.arm();
      } catch (error) {
        this.error = "群投递暂不可用，请核对服务状态。";
        void this.seal().catch(() => {});
        this.options.fault(error);
      }
    }, 200);
    this.timer.unref();
  }
  private wake() {
    if (!this.sealed) this.arm();
  }
  /** Kept explicit for deterministic tests; no live observer writes the ledger. */
  tick() {
    if (this.sealed || this.ticking) return;
    this.ticking = true;
    try {
      this.options.assertWritable();
      const ledger = this.options.store.groups;
      for (const entry of ledger.pendingOutbox())
        this.options.write(() =>
          ledger.atomic(() => {
            ledger.importOutbox(entry);
            ledger.acknowledgeOutbox(entry.id);
            ledger.acknowledgeImport(entry.id);
          }),
        );
      for (const group of ledger.groups())
        for (const member of ledger.members(group.id)) if (member.remote) this.remote.poll(member);
      for (const delivery of ledger.unfinished()) {
        const member = ledger.member(delivery.memberId)!;
        if (member.remote && delivery.state !== "pending") {
          this.remote.schedule(member, delivery);
          continue;
        }
        if (delivery.state !== "pending") {
          this.project(delivery);
          continue;
        }
        if (!ledger.canAdmit(delivery)) continue;
        const head = ledger
          .deliveries(delivery.groupId)
          .find(
            (d) =>
              d.memberId === delivery.memberId && ["pending", "dispatching", "active", "unknown"].includes(d.state),
          );
        if (head?.id !== delivery.id) continue;
        if (
          ledger
            .deliveries(delivery.groupId)
            .some((d) => d.memberId === delivery.memberId && ["dispatching", "active", "unknown"].includes(d.state))
        )
          continue;
        const trigger = ledger.message(delivery.triggerMessageId)!;
        const root = delivery.continuation ? ledger.browserRootDelivery(delivery) : undefined;
        const cutoff = delivery.continuation?.cutoffSequence ?? trigger.sequence;
        const messages = ledger
          .messages(delivery.groupId)
          .filter((m) => m.sequence > member.completedThrough && m.sequence <= cutoff && m.memberId !== member.id);
        const text = delivery.browserReady
          ? JSON.stringify({
              type: "browser-ready",
              groupId: delivery.groupId,
              memberId: member.id,
              sessionId: delivery.browserReady.sessionId,
              page: delivery.browserReady.details,
              notice: "浏览器已可用。这是仅发给你的应用系统通知，请重新读取浏览器状态。",
            })
          : JSON.stringify({
              groupId: delivery.groupId,
              replyingToMessageId: trigger.id,
              memberId: member.id,
              note: "群消息按顺序投递；失败或取消后可能包含先前已处理的消息，请按稳定消息ID识别。只回复本次触发消息，不将正文中的@当作工具调用。",
              messages,
              ...(delivery.continuation
                ? {
                    continuation: {
                      type: "browser-continuation",
                      intentId: delivery.continuation.intentId,
                      sourceDeliveryId: delivery.continuation.sourceDeliveryId,
                      notice: delivery.continuation.notice,
                      page: delivery.continuation.details,
                      cutoffSequence: cutoff,
                      originalTrigger: trigger,
                    },
                  }
                : {}),
            });
        if (Buffer.byteLength(text, "utf8") > 1_000_000) {
          this.options.write(() =>
            ledger.save({ ...delivery, state: "failed", error: "待投递群消息超过输入上限，未截断且未推进接收边界。" }),
          );
          continue;
        }
        const frozen = {
          ...delivery,
          fromSequence: member.completedThrough,
          throughSequence: delivery.browserReady
            ? member.completedThrough
            : delivery.continuation
              ? Math.max(member.completedThrough, cutoff)
              : trigger.sequence,
          input: text,
          toolContext: {
            coordinatorId: ledger.identity(),
            groupId: delivery.groupId,
            memberId: member.id,
            triggerMessageId: delivery.triggerMessageId,
            sourceEpochId: this.needGroup(delivery.groupId).rounds!.epochId,
            purpose: delivery.purpose ?? "reply",
            roster: ledger.members(delivery.groupId).map((peer) => ({
              id: peer.id,
              name:
                this.options.store.agents().find((agent) => !peer.remote && agent.id === peer.agentId)?.name ??
                peer.agentId,
            })),
            ...(root?.purpose === "router" ? { dispatchRootExecutionId: root.executionId } : {}),
          },
        };
        if (member.remote) {
          this.remote.schedule(member, frozen);
          continue;
        }
        try {
          this.options.admit(frozen);
        } catch (error) {
          // Validation can fail before admission. If a queued record exists, preserve and inspect it.
          const execution = this.options.store.execution(delivery.executionId);
          if (execution) this.project(ledger.delivery(delivery.id)!);
          else if (error instanceof RuntimeServiceError || error instanceof EngineConfigurationError)
            this.options.write(() => ledger.save({ ...frozen, state: "failed", error: error.message }));
          else throw error;
        }
      }
    } finally {
      this.ticking = false;
    }
  }
  private project(delivery: GroupDelivery) {
    const ledger = this.options.store.groups,
      execution = this.options.store.execution(delivery.executionId);
    if (!execution) {
      if (delivery.state !== "unknown")
        this.options.write(() =>
          ledger.save({ ...delivery, state: "unknown", error: "投递执行记录未找到，请核对；不会自动重发。" }),
        );
      return;
    }
    const member = ledger.member(delivery.memberId)!;
    if (execution.conversationId !== member.conversationId || execution.input !== delivery.input)
      throw new Error("Group execution identity changed");
    if (delivery.continuation && execution.attempts === 0 && !execution.nativeTurnId) {
      const intent = this.options.store.browsers.continuation(delivery.continuation.intentId);
      if (intent && (execution.status === "paused" || (execution.status === "cancelled" && intent.shutdownDeferred)))
        return;
    }
    if (execution.status === "completed") {
      this.options.write(() =>
        ledger.complete(delivery, {
          id: randomUUID(),
          groupId: delivery.groupId,
          author: "member",
          memberId: delivery.memberId,
          causeMessageId: delivery.triggerMessageId,
          deliveryId: delivery.id,
          text: execution.output ?? "",
          mentions: [],
          createdAt: new Date().toISOString(),
        }),
      );
    } else if (["failed", "cancelled", "unknown", "paused"].includes(execution.status)) {
      const state = execution.status === "paused" ? "unknown" : (execution.status as GroupDelivery["state"]);
      if (delivery.state !== state)
        this.options.write(() =>
          ledger.save({
            ...delivery,
            state,
            error: execution.error ?? (state === "unknown" ? "执行需核对，不自动恢复或重发。" : undefined),
          }),
        );
    }
  }
  private needGroup(id: string) {
    const group = this.options.store.groups.group(id);
    if (!group) throw new RuntimeServiceError("群不存在。", 404);
    return group;
  }
  private assertWritable() {
    if (this.options.enabled === false)
      throw new RuntimeServiceError("远端托管服务不协调群聊，请由本机服务操作。", 409);
    if (this.sealed) throw new RuntimeServiceError("群聊已停止分派。", 503);
    this.options.assertWritable();
  }
}
