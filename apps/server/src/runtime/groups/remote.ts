import { randomUUID } from "node:crypto";
import type {
  GroupDelivery,
  GroupOutboxEntry,
  GroupMember,
  GroupWorkerBinding,
  GroupWorkerDelivery,
  RemoteGroupMemberInput,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import type { RemoteHostService } from "../remotes/service.js";
import { requestHash } from "../remotes/runtime-actions.js";
import { RemoteError } from "../remotes/types.js";
import { RuntimeServiceError } from "../service-errors.js";
import { checkToolContext, contextHash } from "./context.js";
import { groupInputHash } from "./worker.js";
interface Options {
  store: RuntimeStorage;
  remotes: RemoteHostService;
  assertWritable(): void;
  write<T>(operation: () => T): T;
  fault(error: unknown): void;
}
/** Only the local coordinator holds SSH authority. Workers never route groups. */
export class RemoteGroupCoordinator {
  private sealed = false;
  private readonly flights = new Map<string, { promise: Promise<unknown>; groupId: string; admission: boolean }>();
  private readonly outboxCandidates = new Map<string, Map<string, GroupMember>>();
  private readonly candidates = new Map<string, Map<string, { member: GroupMember; delivery: GroupDelivery }>>();
  constructor(private readonly options: Options) {
    for (const group of options.store.groups.groups())
      for (const member of options.store.groups.members(group.id))
        if (member.remote?.state === "creating")
          this.update(member, { state: "unknown", error: "服务重启前绑定未确认，请只读核对。" });
  }
  async add(groupId: string, input: RemoteGroupMemberInput): Promise<GroupMember> {
    this.assertWritable();
    const ledger = this.options.store.groups,
      group = ledger.group(groupId);
    if (!group) throw new RuntimeServiceError("群不存在。", 404);
    if (this.flights.has(input.hostId)) throw new RuntimeServiceError("该远端群操作尚在进行，请稍后重试。", 409);
    const old = ledger.member(input.id),
      setupIntentHash = requestHash(input);
    if (old) {
      if (
        old.groupId !== groupId ||
        old.agentId !== input.agentId ||
        old.conversationId !== input.conversationId ||
        old.remote?.hostId !== input.hostId
      )
        throw new RuntimeServiceError("远端群成员身份已使用。", 409);
      if (old.remote.setupIntentHash === setupIntentHash) return this.reconcile(old);
      if (old.remote.state !== "rejected")
        throw new RuntimeServiceError("已有绑定结果未确认或已完成；只能读取核对，不可用新请求绕过。", 409);
    }
    if (
      ledger
        .members(groupId)
        .some((m) => m.id !== input.id && m.remote?.hostId === input.hostId && m.agentId === input.agentId)
    )
      throw new RuntimeServiceError("该设备 Agent 已在本群。", 409);
    if (
      ledger
        .groups()
        .some((g) =>
          ledger
            .members(g.id)
            .some(
              (m) =>
                m.id !== input.id && m.remote?.hostId === input.hostId && m.conversationId === input.conversationId,
            ),
        )
    )
      throw new RuntimeServiceError("远端群会话身份已使用。", 409);
    const cwd = this.options.remotes.selectedGroupDirectory(input.hostId, input.instanceId, input.selectionId);
    const member: GroupMember = {
      id: input.id,
      groupId,
      agentId: input.agentId,
      conversationId: input.conversationId,
      completedThrough: old?.completedThrough ?? 0,
      remote: {
        hostId: input.hostId,
        bindingId: old?.remote?.bindingId ?? randomUUID(),
        setupRequestId: randomUUID(),
        setupIntentHash,
        coordinatorId: ledger.identity(),
        cwd,
        instanceId: input.instanceId,
        state: "creating",
      },
    };
    this.options.write(() =>
      ledger.atomic(() => {
        if (old) ledger.saveMember(member);
        else ledger.addMember(member);
        ledger.pause(groupId, group.revision, group.rounds?.manualPaused ?? group.paused);
      }),
    );
    return this.run(input.hostId, groupId, false, async () => {
      const remote = member.remote!;
      try {
        const result = await this.options.remotes.mutateRuntime(
          input.hostId,
          input.instanceId,
          remote.setupRequestId,
          "createGroupBinding",
          {
            binding: {
              id: remote.bindingId,
              coordinatorId: remote.coordinatorId,
              groupId,
              memberId: input.id,
              agentId: input.agentId,
              conversationId: input.conversationId,
              selectionId: input.selectionId,
            },
          },
          undefined,
          () => this.assertWritable(),
        );
        if (result.operation.state === "accepted" && result.result)
          return this.acceptBinding(member, result.result as GroupWorkerBinding, input.instanceId);
        return this.update(member, {
          state: result.operation.state === "rejected" ? "rejected" : "unknown",
          error: result.operation.error ?? "群绑定结果未确认，请只读核对。",
        });
      } catch (error) {
        const journal = this.options.remotes.store.runtimeOperation(remote.setupRequestId);
        if (!journal && (error instanceof RemoteError || error instanceof RuntimeServiceError))
          return this.update(member, { state: "rejected", error: "群绑定未发送，请核对连接和目录后重试。" });
        if (error instanceof RemoteError || error instanceof RuntimeServiceError || journal)
          return this.update(member, { state: "unknown", error: "群绑定结果未确认，请只读核对。" });
        throw error;
      }
    });
  }
  async reconcile(member: GroupMember): Promise<GroupMember> {
    if (!member.remote) throw new RuntimeServiceError("成员不是远端群成员。", 400);
    const old = this.flights.get(member.remote.hostId);
    if (old) await old.promise;
    return this.run(member.remote.hostId, member.groupId, false, async () => {
      try {
        return await this.verify(this.options.store.groups.member(member.id)!);
      } catch (error) {
        if (error instanceof RemoteError || error instanceof RuntimeServiceError)
          return this.update(member, { error: "远端群绑定尚未核对，请先连接正确设备。" });
        throw error;
      }
    });
  }
  schedule(member: GroupMember, delivery: GroupDelivery) {
    if (this.sealed || !member.remote) return;
    let queue = this.candidates.get(member.remote.hostId);
    if (!queue) {
      queue = new Map();
      this.candidates.set(member.remote.hostId, queue);
    }
    queue.set(delivery.id, { member, delivery });
    queueMicrotask(() => this.drain(member.remote!.hostId));
  }
  poll(member: GroupMember) {
    if (this.sealed || !member.remote || member.remote.state !== "ready") return;
    let queue = this.outboxCandidates.get(member.remote.hostId);
    if (!queue) {
      queue = new Map();
      this.outboxCandidates.set(member.remote.hostId, queue);
    }
    queue.set(member.id, member);
    queueMicrotask(() => this.drain(member.remote!.hostId));
  }
  private async pullOutbox(original: GroupMember) {
    try {
      const member = await this.verify(original),
        remote = member.remote!,
        ledger = this.options.store.groups;
      for (const { id, requestHash: expectedHash } of ledger.pendingImportAcks(member.id)) {
        const acknowledged = await this.options.remotes.acknowledgeGroupOutbox(
          remote.hostId,
          remote.instanceId!,
          remote.bindingId,
          remote.coordinatorId,
          id,
        );
        this.validateAck(member, acknowledged, expectedHash);
        this.options.write(() => ledger.acknowledgeImport(id));
      }
      const page = await this.options.remotes.groupOutbox(
        remote.hostId,
        remote.instanceId!,
        remote.bindingId,
        remote.coordinatorId,
      );
      this.acceptBinding(member, page.binding, remote.instanceId!);
      for (const entry of page.entries) {
        checkToolContext(entry.context, page.binding);
        if (
          entry.dataId !== remote.dataId ||
          entry.bindingId !== remote.bindingId ||
          entry.coordinatorId !== remote.coordinatorId ||
          entry.groupId !== member.groupId ||
          entry.memberId !== member.id ||
          !entry.context ||
          !["send", "dispatch"].includes(entry.kind) ||
          (entry.kind === "dispatch"
            ? entry.context.purpose !== "router" || entry.text !== undefined
            : typeof entry.text !== "string" || Buffer.byteLength(entry.text, "utf8") > 64000 || !entry.text.trim()) ||
          !Array.isArray(entry.memberIds) ||
          entry.memberIds.length < 1 ||
          entry.memberIds.length > 20 ||
          new Set(entry.memberIds).size !== entry.memberIds.length ||
          entry.memberIds.some(
            (id) => typeof id !== "string" || id === member.id || !entry.context.roster.some((peer) => peer.id === id),
          ) ||
          entry.requestHash !==
            requestHash(
              entry.kind === "dispatch"
                ? { kind: entry.kind, memberIds: entry.memberIds }
                : { kind: entry.kind, text: entry.text, memberIds: entry.memberIds },
            ) ||
          ![entry.id, entry.executionId, entry.requestId].every(
            (value) => typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value),
          ) ||
          !Number.isSafeInteger(entry.attempt) ||
          entry.attempt < 1 ||
          typeof entry.createdAt !== "string" ||
          entry.createdAt.length > 100
        )
          throw new RemoteError("远端群工具动作身份或内容不匹配。", 502);
        const source = ledger
          .deliveries(member.groupId)
          .find((delivery) => delivery.executionId === entry.executionId && delivery.memberId === member.id);
        if (!source || contextHash(source.toolContext) !== contextHash(entry.context))
          throw new RemoteError("远端群工具缺少对应投递证明。", 502);
        this.options.write(() => ledger.importOutbox(entry));
        const acknowledged = await this.options.remotes.acknowledgeGroupOutbox(
          remote.hostId,
          remote.instanceId!,
          remote.bindingId,
          remote.coordinatorId,
          entry.id,
        );
        this.validateAck(member, acknowledged, entry.requestHash);
        this.options.write(() => ledger.acknowledgeImport(entry.id));
      }
      const latest = ledger.member(member.id)!;
      if (latest.remote?.outboxError) this.update(latest, { outboxError: undefined });
    } catch (error) {
      if (error instanceof RemoteError || error instanceof RuntimeServiceError) {
        const latest = this.options.store.groups.member(original.id)!;
        if (latest.remote?.outboxError !== error.message) this.update(latest, { outboxError: error.message });
        return;
      }
      throw error;
    }
  }
  private validateAck(member: GroupMember, entry: GroupOutboxEntry, expectedHash: string) {
    const remote = member.remote!,
      source = this.options.store.groups
        .deliveries(member.groupId)
        .find((delivery) => delivery.executionId === entry.executionId && delivery.memberId === member.id);
    if (
      !source ||
      entry.dataId !== remote.dataId ||
      entry.groupId !== member.groupId ||
      entry.memberId !== member.id ||
      entry.bindingId !== remote.bindingId ||
      entry.coordinatorId !== remote.coordinatorId ||
      entry.requestHash !== expectedHash ||
      contextHash(entry.context) !== contextHash(source.toolContext)
    )
      throw new RemoteError("群工具确认身份不匹配，保留待核对标记。", 502);
  }
  private readonly preferOutbox = new Set<string>();
  private drain(hostId: string) {
    if (this.sealed || this.flights.has(hostId)) return;
    const polls = this.outboxCandidates.get(hostId);
    const queue = this.candidates.get(hostId);
    if (polls?.size && (this.preferOutbox.has(hostId) || !queue?.size)) {
      this.preferOutbox.delete(hostId);
      const [id, member] = polls.entries().next().value!;
      polls.delete(id);
      void this.run(hostId, member.groupId, false, () => this.pullOutbox(member)).catch((error) => {
        this.sealed = true;
        this.options.fault(error);
      });
      return;
    }
    if (!queue) return;
    this.preferOutbox.add(hostId);
    for (const [id, candidate] of queue) {
      queue.delete(id);
      const latest = this.options.store.groups.delivery(id),
        member = this.options.store.groups.member(candidate.member.id);
      if (
        !latest ||
        !member?.remote ||
        !["pending", "dispatching", "active", "unknown"].includes(latest.state) ||
        (latest.state === "pending" && !this.options.store.groups.canAdmit(latest))
      )
        continue;
      const delivery = latest.state === "pending" ? { ...candidate.delivery, state: latest.state } : latest;
      try {
        void this.run(hostId, member.groupId, delivery.state === "pending", () => this.process(member, delivery)).catch(
          (error) => {
            this.sealed = true;
            this.options.fault(error);
          },
        );
      } catch (error) {
        this.sealed = true;
        this.options.fault(error);
      }
      return;
    }
  }
  seal(): Promise<void> {
    this.sealed = true;
    this.candidates.clear();
    this.outboxCandidates.clear();
    return this.wait();
  }
  async wait(groupId?: string) {
    await Promise.all(
      [...this.flights.values()]
        .filter((flight) => groupId === undefined || (flight.groupId === groupId && flight.admission))
        .map((flight) => flight.promise),
    );
  }
  private run<T>(hostId: string, groupId: string, admission: boolean, operation: () => Promise<T>): Promise<T> {
    this.assertWritable();
    if (this.flights.has(hostId)) throw new RuntimeServiceError("该远端群成员正在核对，请稍后读取。", 409);
    const promise = Promise.resolve().then(operation);
    this.flights.set(hostId, { promise, groupId, admission });
    return promise.finally(() => {
      if (this.flights.get(hostId)?.promise === promise) this.flights.delete(hostId);
      queueMicrotask(() => this.drain(hostId));
    });
  }
  private async verify(member: GroupMember) {
    const remote = member.remote!,
      state = this.options.remotes.state(remote.hostId);
    if (state.phase !== "connected" || !state.runtime) throw new RemoteError("设备尚未连接，不会自动启动或认证。", 409);
    const binding = await this.options.remotes.groupBinding(
      remote.hostId,
      state.runtime.instanceId,
      remote.bindingId,
      remote.coordinatorId,
    );
    return this.acceptBinding(member, binding, state.runtime.instanceId);
  }
  private acceptBinding(member: GroupMember, binding: GroupWorkerBinding, instanceId: string) {
    const remote = member.remote!;
    if (
      binding.id !== remote.bindingId ||
      binding.coordinatorId !== remote.coordinatorId ||
      binding.groupId !== member.groupId ||
      binding.memberId !== member.id ||
      binding.agentId !== member.agentId ||
      binding.conversationId !== member.conversationId ||
      binding.cwd !== remote.cwd ||
      (remote.dataId !== undefined && remote.dataId !== binding.dataId)
    )
      throw new RemoteError("持久群绑定或设备数据身份不匹配，不会重建或投递。", 409);
    return this.update(member, { state: "ready", dataId: binding.dataId, instanceId, error: undefined });
  }
  private update(member: GroupMember, patch: Partial<NonNullable<GroupMember["remote"]>>) {
    const latest = this.options.store.groups.member(member.id)!;
    const next = { ...latest, remote: { ...latest.remote!, ...patch } };
    if (JSON.stringify(next) !== JSON.stringify(latest))
      this.options.write(() => this.options.store.groups.saveMember(next));
    return next;
  }
  private block(delivery: GroupDelivery, error: string, state = delivery.state) {
    if (delivery.error !== error || delivery.state !== state)
      this.options.write(() => this.options.store.groups.save({ ...delivery, state, error }));
  }
  private async process(original: GroupMember, originalDelivery: GroupDelivery) {
    let member = original,
      delivery = originalDelivery;
    const ledger = this.options.store.groups;
    try {
      if (member.remote!.state === "rejected") {
        this.block(delivery, "远端群绑定被拒绝，请重新选择目录后明确重试。");
        return;
      }
      member = await this.verify(member);
      const remote = member.remote!;
      const latest = ledger.delivery(delivery.id)!;
      delivery =
        latest.state === "pending"
          ? {
              ...latest,
              fromSequence: originalDelivery.fromSequence,
              throughSequence: originalDelivery.throughSequence,
              input: originalDelivery.input,
              toolContext: originalDelivery.toolContext,
            }
          : latest;
      if (delivery.state !== "pending") {
        const receipt = await this.options.remotes.groupDelivery(
          remote.hostId,
          remote.instanceId,
          remote.bindingId,
          delivery.id,
          remote.coordinatorId,
        );
        this.project(member, delivery, receipt);
        return;
      }
      if (this.sealed || !ledger.canAdmit(delivery)) return;
      if (!this.options.write(() => ledger.admit(delivery, () => {}))) return;
      delivery = ledger.delivery(delivery.id)!;
      const result = await this.options.remotes.mutateRuntime(
        remote.hostId,
        remote.instanceId,
        delivery.id,
        "deliverGroup",
        {
          delivery: {
            id: delivery.id,
            dataId: remote.dataId,
            coordinatorId: remote.coordinatorId,
            groupId: member.groupId,
            memberId: member.id,
            executionId: delivery.executionId,
            input: delivery.input,
            toolContext: delivery.toolContext,
          },
        },
        remote.bindingId,
        () => {
          if (this.sealed || !ledger.canSendReserved(delivery.id))
            throw new RemoteError("群已暂停，投递尚未发送。", 409);
        },
      );
      if (result.operation.state === "rejected") this.options.write(() => ledger.releaseRound(delivery.id));
      else this.options.write(() => ledger.commitRound(delivery.id));
      if (result.operation.state === "accepted" && result.result)
        this.project(member, delivery, result.result as GroupWorkerDelivery);
      else
        this.block(
          delivery,
          result.operation.error ?? "远端群投递结果需核对。",
          result.operation.state === "rejected" ? "failed" : "unknown",
        );
    } catch (error) {
      if (!(error instanceof RemoteError || error instanceof RuntimeServiceError)) throw error;
      const journal = this.options.remotes.store.runtimeOperation(delivery.id);
      const latest = ledger.delivery(delivery.id)!;
      if (originalDelivery.state === "pending" && !journal) this.options.write(() => ledger.releaseRound(delivery.id));
      else if (journal) this.options.write(() => ledger.commitRound(delivery.id));
      this.block(
        latest,
        "远端群投递暂不可确认，请连接后只读核对；不会自动重发。",
        originalDelivery.state === "pending" && !journal ? "pending" : "unknown",
      );
    }
  }
  private project(member: GroupMember, delivery: GroupDelivery, receipt: GroupWorkerDelivery) {
    const remote = member.remote!,
      execution = receipt.execution;
    if (
      receipt.id !== delivery.id ||
      receipt.bindingId !== remote.bindingId ||
      receipt.dataId !== remote.dataId ||
      receipt.coordinatorId !== remote.coordinatorId ||
      receipt.groupId !== member.groupId ||
      receipt.memberId !== member.id ||
      receipt.agentId !== member.agentId ||
      receipt.conversationId !== member.conversationId ||
      receipt.executionId !== delivery.executionId ||
      receipt.inputHash !== groupInputHash(delivery.input ?? "") ||
      (receipt.contextHash ?? contextHash()) !== contextHash(delivery.toolContext) ||
      !execution ||
      execution.id !== delivery.executionId ||
      execution.conversationId !== member.conversationId ||
      execution.agentId !== member.agentId
    )
      throw new RemoteError("群投递回执不匹配，未更新群结果。", 409);
    this.options.write(() => this.options.store.groups.commitRound(delivery.id));
    if (execution.status === "completed")
      this.options.write(() =>
        this.options.store.groups.complete(delivery, {
          id: randomUUID(),
          groupId: delivery.groupId,
          author: "member",
          memberId: member.id,
          causeMessageId: delivery.triggerMessageId,
          deliveryId: delivery.id,
          text: execution.output ?? "",
          mentions: [],
          createdAt: new Date().toISOString(),
        }),
      );
    else if (["failed", "cancelled"].includes(execution.status))
      this.block(delivery, execution.error ?? "远端执行未完成。", execution.status as "failed" | "cancelled");
    else if (["unknown", "paused"].includes(execution.status))
      this.block(delivery, execution.error ?? "远端执行需核对，不会重放。", "unknown");
    else if (["queued", "running", "retrying"].includes(execution.status))
      this.options.write(() => this.options.store.groups.save({ ...delivery, state: "active", error: undefined }));
    else throw new RemoteError("群执行状态无效。", 502);
  }
  private assertWritable() {
    if (this.sealed) throw new RuntimeServiceError("群已停止分派。", 503);
    this.options.assertWritable();
  }
}
