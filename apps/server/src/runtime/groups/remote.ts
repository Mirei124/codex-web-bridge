import {
  groupAttachmentAccess,
  groupAttachmentDenied,
  type GroupAttachmentAccessService,
} from "./attachment-access.js";
import type { AttachmentFetchRequest } from "./attachment-relay.js";
import { publishCronGroupIntent } from "../cron/group-delivery.js";
import { randomUUID } from "node:crypto";
import {
  groupAliasKey,
  type GroupMembershipChange,
  type GroupDelivery,
  type GroupOutboxEntry,
  type GroupMember,
  type GroupWorkerBinding,
  type GroupWorkerDelivery,
  type RemoteGroupMemberInput,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import type { RemoteHostService } from "../remotes/service.js";
import { requestHash } from "../remotes/runtime-actions.js";
import { RemoteError } from "../remotes/types.js";
import { RuntimeServiceError } from "../service-errors.js";
import { checkToolContext, contextHash } from "./context.js";
import { remoteGroupHistory } from "./history.js";
import { projectGroupSteering } from "./interactions.js";
import { groupActionHash } from "./publication.js";
import { groupInputHash } from "./worker.js";
interface Options {
  store: RuntimeStorage;
  attachments?: GroupAttachmentAccessService;
  remotes: RemoteHostService;
  assertWritable(): void;
  write<T>(operation: () => T): T;
  fault(error: unknown): void;
}
/** Only the local coordinator holds SSH authority. Workers never route groups. */
export class RemoteGroupCoordinator {
  private sealed = false;
  private readonly flights = new Map<string, { promise: Promise<unknown>; groupId: string; admission: boolean }>();
  private readonly attachmentFetches = new Map<string, number>();
  private readonly steeringAfter = new Map<string, string>();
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
      if (old.departedAt) throw new RuntimeServiceError("原成员已离群，重新加入必须使用新身份。", 409);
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
    const { snapshot } = await this.options.remotes.runtimeSnapshot(input.hostId, input.instanceId);
    this.assertWritable();
    if (ledger.group(groupId)?.revision !== group.revision || this.flights.has(input.hostId))
      throw new RuntimeServiceError("群配置已变化，请重新读取。", 409);
    const agent = (snapshot.agents as { id: string; name?: string; archived?: boolean }[])?.find(
      (entry) => entry.id === input.agentId,
    );
    if (agent?.archived) throw new RuntimeServiceError("远端 Agent 已归档。", 409);
    const alias = (input.alias ?? agent?.name ?? input.agentId).trim();
    if (!alias || alias.length > 100 || /[\u0000-\u001f\u007f]/u.test(alias))
      throw new RuntimeServiceError("群成员名称无效。", 400);
    if (
      ledger
        .members(groupId)
        .some((value) => value.id !== input.id && groupAliasKey(ledger.memberName(value)) === groupAliasKey(alias))
    )
      throw new RuntimeServiceError("群成员名称已使用，请指定唯一别名。", 409);
    const cwd = this.options.remotes.selectedGroupDirectory(input.hostId, input.instanceId, input.selectionId);
    const member: GroupMember = {
      id: input.id,
      groupId,
      agentId: input.agentId,
      conversationId: input.conversationId,
      alias,
      cwd,
      completedThrough: old?.completedThrough ?? ledger.lastSequence(groupId),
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
  async move(member: GroupMember, input: Extract<GroupMembershipChange, { action: "move" }>) {
    const remote = member.remote!;
    const ledger = this.options.store.groups;
    if (input.cwd || !input.selectionId || !input.instanceId || remote.state !== "ready" || !remote.dataId)
      throw new RuntimeServiceError("请先连接已确认的成员设备并选择新目录。", 409);
    const cwd = this.options.remotes.selectedGroupDirectory(remote.hostId, input.instanceId, input.selectionId);
    if (cwd === remote.cwd || ledger.memberBinding(member.id, input.conversationId))
      throw new RuntimeServiceError("请选择新目录和未使用的会话。", 409);
    return this.run(remote.hostId, member.groupId, false, async () => {
      const { member: current } = await this.verify(member);
      if (
        ledger.group(member.groupId)?.revision !== input.expectedRevision ||
        current.departedAt ||
        current.pendingMove
      )
        throw new RuntimeServiceError("群配置已变化，请重新读取。", 409);
      const candidate = {
        conversationId: input.conversationId,
        remote: {
          ...current.remote!,
          instanceId: input.instanceId!,
          bindingId: randomUUID(),
          setupRequestId: randomUUID(),
          setupIntentHash: requestHash(input),
          cwd,
          state: "creating" as const,
        },
      };
      this.options.write(() =>
        ledger.atomic(() => {
          ledger.saveMember({ ...current, pendingMove: candidate });
          ledger.touch(member.groupId);
        }),
      );
      try {
        const result = await this.options.remotes.mutateRuntime(
          remote.hostId,
          input.instanceId!,
          candidate.remote.setupRequestId,
          "createGroupBinding",
          {
            binding: {
              id: candidate.remote.bindingId,
              coordinatorId: remote.coordinatorId,
              groupId: member.groupId,
              memberId: member.id,
              agentId: member.agentId,
              conversationId: candidate.conversationId,
              selectionId: input.selectionId,
            },
          },
        );
        if (result.operation.state === "accepted" && result.result)
          return await this.finishMove(current, candidate, result.result as GroupWorkerBinding);
        if (result.operation.state === "rejected") {
          this.options.write(() => ledger.saveMember({ ...ledger.member(member.id)!, pendingMove: undefined }));
          throw new RuntimeServiceError(result.operation.error ?? "新目录绑定被远端拒绝。", 409);
        }
      } catch (error) {
        if (!ledger.member(member.id)?.pendingMove) throw error;
        if (!(error instanceof RemoteError || error instanceof RuntimeServiceError)) throw error;
      }
      throw new RuntimeServiceError("目录切换结果未确认，请核对原请求。", 502);
    });
  }
  private async finishMove(
    member: GroupMember,
    candidate: NonNullable<GroupMember["pendingMove"]>,
    proof: GroupWorkerBinding,
  ) {
    const ledger = this.options.store.groups;
    const current = ledger.member(member.id)!;
    if (current.pendingMove?.remote.bindingId !== candidate.remote.bindingId || current.departedAt)
      throw new RuntimeServiceError("成员目录切换身份已变化。", 409);
    const next = {
      ...current,
      conversationId: candidate.conversationId,
      cwd: candidate.remote.cwd,
      remote: { ...candidate.remote, state: "ready" as const },
      pendingMove: undefined,
    };
    this.bindingProof(next, proof);
    await this.pausePlans(current);
    return this.options.write(() =>
      ledger.atomic(() => {
        const changed = ledger.system(member.groupId, `${ledger.memberName(current)} 已更换工作目录。`);
        ledger.moveMember(
          { ...current, remote: { ...current.remote!, plansPaused: true }, pendingMove: undefined },
          { ...next, completedThrough: changed.sequence, historyAfter: changed.sequence },
        );
        ledger.touch(member.groupId);
        return ledger.member(member.id)!;
      }),
    );
  }
  async reconcile(member: GroupMember): Promise<GroupMember> {
    if (!member.remote) throw new RuntimeServiceError("成员不是远端群成员。", 400);
    const old = this.flights.get(member.remote.hostId);
    if (old) await old.promise;
    return this.run(member.remote.hostId, member.groupId, false, async () => {
      try {
        const latest = this.options.store.groups.member(member.id)!;
        if (latest.pendingMove) {
          const { remote } = latest.pendingMove;
          const state = this.options.remotes.state(remote.hostId);
          if (state.phase !== "connected" || !state.runtime) throw new RemoteError("设备尚未连接。", 409);
          const proof = await this.options.remotes.groupBinding(
            remote.hostId,
            state.runtime.instanceId,
            remote.bindingId,
            remote.coordinatorId,
          );
          return this.finishMove(
            latest,
            { ...latest.pendingMove, remote: { ...remote, instanceId: state.runtime.instanceId } },
            proof,
          );
        }
        return (await this.verify(latest)).member;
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
    queue.set(member.remote.bindingId, member);
    queueMicrotask(() => this.drain(member.remote!.hostId));
  }
  private async pausePlans(member: GroupMember) {
    const remote = member.remote!;
    await this.options.remotes.freezeGroupCron(
      remote.hostId,
      remote.instanceId,
      remote.bindingId,
      remote.coordinatorId,
      !!member.departedAt,
    );
  }
  private async pullOutbox(original: GroupMember) {
    try {
      const { member } = await this.verify(original),
        remote = member.remote!,
        ledger = this.options.store.groups;
      if (member.departedAt && !remote.plansPaused) {
        await this.pausePlans(member);
        this.update(member, { plansPaused: true });
      }
      for (const { id, requestHash: expectedHash } of ledger.pendingImportAcks(member.id, remote.bindingId)) {
        const acknowledged = await this.options.remotes.acknowledgeGroupOutbox(
          remote.hostId,
          remote.instanceId!,
          remote.bindingId,
          remote.coordinatorId,
          id,
          ledger.outboxPublication(id),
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
      for (const intent of page.scheduled ?? []) {
        const current = ledger.member(member.id);
        if (
          !current ||
          current.departedAt ||
          current.conversationId !== page.binding.conversationId ||
          current.remote?.bindingId !== remote.bindingId ||
          intent.conversationId !== page.binding.conversationId
        )
          continue;
        this.options.write(() => publishCronGroupIntent(this.options.store, current, intent));
      }
      const unconfirmed = ledger.unconfirmedSteering(remote.bindingId);
      const start = unconfirmed.findIndex((intent) => intent.id === this.steeringAfter.get(remote.bindingId)) + 1;
      for (const intent of [...unconfirmed.slice(start), ...unconfirmed.slice(0, start)].slice(0, 8)) {
        this.steeringAfter.set(remote.bindingId, intent.id);
        const receipt = await this.options.remotes.groupSteering(
          remote.hostId,
          remote.instanceId!,
          remote.bindingId,
          remote.coordinatorId,
          intent,
        );
        if (receipt && receipt.state !== "sending")
          this.options.write(() => projectGroupSteering(this.options.store, intent, receipt));
      }
      for (const request of page.history ?? []) {
        const result = await remoteGroupHistory(this.options.store, member, request, (id) =>
          this.options.remotes.groupDelivery(
            remote.hostId,
            remote.instanceId!,
            remote.bindingId,
            id,
            remote.coordinatorId,
          ),
        );
        await this.options.remotes.resolveGroupHistory(
          remote.hostId,
          remote.instanceId!,
          remote.bindingId,
          remote.coordinatorId,
          request.id,
          result,
        );
      }
      for (const request of page.attachmentFetches ?? []) await this.fetchAttachments(member, request);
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
          (entry.summarize !== undefined && (entry.kind !== "dispatch" || entry.summarize !== true)) ||
          entry.context.purpose === "summary" ||
          (entry.kind === "dispatch"
            ? entry.context.purpose !== "router" || entry.text !== undefined
            : typeof entry.text !== "string" || Buffer.byteLength(entry.text, "utf8") > 64000 || !entry.text.trim()) ||
          (entry.all !== undefined && (entry.all !== true || entry.kind !== "send" || !entry.context.canMentionAll)) ||
          !Array.isArray(entry.memberIds) ||
          (!entry.all && entry.memberIds.length < 1) ||
          entry.memberIds.length > 20 ||
          new Set(entry.memberIds).size !== entry.memberIds.length ||
          entry.memberIds.some(
            (id) => typeof id !== "string" || id === member.id || !entry.context.roster.some((peer) => peer.id === id),
          ) ||
          (entry.quoteMessageId !== undefined && (entry.kind !== "send" || typeof entry.quoteMessageId !== "string")) ||
          entry.requestHash !== groupActionHash(entry) ||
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
        if (
          !source ||
          (source.conversationId && source.conversationId !== member.conversationId) ||
          contextHash(source.toolContext) !== contextHash(entry.context)
        )
          throw new RemoteError("远端群工具缺少对应投递证明。", 502);
        this.options.write(() => ledger.importOutbox(entry));
        const acknowledged = await this.options.remotes.acknowledgeGroupOutbox(
          remote.hostId,
          remote.instanceId!,
          remote.bindingId,
          remote.coordinatorId,
          entry.id,
          ledger.outboxPublication(entry.id),
        );
        this.validateAck(member, acknowledged, entry.requestHash);
        this.options.write(() => ledger.acknowledgeImport(entry.id));
      }
      const latest = ledger.memberBinding(member.id, member.conversationId)!;
      if (latest.remote?.outboxError) this.update(latest, { outboxError: undefined });
    } catch (error) {
      if (error instanceof RemoteError || error instanceof RuntimeServiceError) {
        const latest = this.options.store.groups.memberBinding(original.id, original.conversationId)!;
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
        member = latest && this.options.store.groups.memberForDelivery(latest);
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
    return {
      member: this.acceptBinding(member, binding, state.runtime.instanceId),
      supportsGroupMentionAll: binding.supportsGroupMentionAll === true,
      supportsGroupAttachments: binding.supportsGroupAttachments === true,
    };
  }
  private async fetchAttachments(member: GroupMember, request: AttachmentFetchRequest) {
    const remote = member.remote!;
    const now = Date.now();
    for (const [id, expiry] of this.attachmentFetches) if (expiry <= now) this.attachmentFetches.delete(id);
    if (this.attachmentFetches.has(request.id)) return;
    this.attachmentFetches.set(request.id, now + 180_000);
    try {
      const attachments = this.options.attachments;
      if (!attachments) throw groupAttachmentDenied();
      const validate = () => {
        const current = groupAttachmentAccess(this.options.store, request);
        if (
          current.member.id !== member.id ||
          current.member.conversationId !== member.conversationId ||
          current.member.remote?.bindingId !== remote.bindingId
        )
          throw groupAttachmentDenied();
        return current;
      };
      const { delivery, sources } = validate();
      const proof = await this.options.remotes.groupDelivery(
        remote.hostId,
        remote.instanceId!,
        remote.bindingId,
        delivery.id,
        remote.coordinatorId,
      );
      if (
        proof.id !== delivery.id ||
        proof.bindingId !== remote.bindingId ||
        proof.dataId !== remote.dataId ||
        proof.coordinatorId !== remote.coordinatorId ||
        proof.groupId !== member.groupId ||
        proof.memberId !== member.id ||
        proof.agentId !== member.agentId ||
        proof.conversationId !== member.conversationId ||
        proof.executionId !== request.executionId ||
        proof.execution?.id !== request.executionId ||
        proof.execution.status !== "running" ||
        proof.execution.attempts !== request.attempt ||
        proof.contextHash !== request.contextHash ||
        !delivery.input ||
        proof.inputHash !== groupInputHash(delivery.input)
      )
        throw groupAttachmentDenied();
      let sequence = 0;
      for (const source of sources) {
        for await (const frame of attachments.frames(delivery, source)) {
          if (this.sealed) throw groupAttachmentDenied();
          validate();
          await this.options.remotes.groupAttachmentResult(remote, request.id, {
            attachmentId: source.id,
            frame,
            sequence: sequence++,
          });
        }
      }
      validate();
      await this.options.remotes.groupAttachmentResult(remote, request.id, { state: "complete" });
    } catch {
      await this.options.remotes.groupAttachmentResult(remote, request.id, { state: "unavailable" }).catch(() => {});
    }
  }
  private bindingProof(member: GroupMember, binding: GroupWorkerBinding) {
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
  }
  private acceptBinding(member: GroupMember, binding: GroupWorkerBinding, instanceId: string) {
    this.bindingProof(member, binding);
    const ledger = this.options.store.groups;
    return this.options.write(() =>
      ledger.atomic(() => {
        const current = ledger.memberBinding(member.id, member.conversationId)!;
        const first = current.remote?.state !== "ready" && !current.departedAt;
        if (
          first &&
          ledger
            .members(member.groupId)
            .some(
              (peer) =>
                peer.id !== member.id &&
                peer.agentId === member.agentId &&
                peer.remote?.dataId === binding.dataId &&
                peer.remote.state === "ready",
            )
        )
          return this.update(member, { state: "rejected", error: "该设备 Agent 已在本群。" });
        const value = this.update(member, { state: "ready", dataId: binding.dataId, instanceId, error: undefined });
        if (!first) return value;
        const joined = ledger.system(member.groupId, `${ledger.memberName(value)} 加入了群。`);
        const added = { ...value, completedThrough: joined.sequence - 1, historyAfter: joined.sequence - 1 };
        ledger.saveMember(added);
        return added;
      }),
    );
  }
  private update(member: GroupMember, patch: Partial<NonNullable<GroupMember["remote"]>>) {
    const latest = this.options.store.groups.memberBinding(member.id, member.conversationId)!;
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
      const verified = await this.verify(member);
      member = verified.member;
      const remote = member.remote!;
      const latest = ledger.delivery(delivery.id)!;
      delivery =
        latest.state === "pending"
          ? {
              ...latest,
              fromSequence: originalDelivery.fromSequence,
              throughSequence: originalDelivery.throughSequence,
              input: originalDelivery.input,
              toolContext:
                originalDelivery.toolContext &&
                verified.supportsGroupMentionAll &&
                ledger.group(delivery.groupId)?.assistantMemberId === member.id
                  ? { ...originalDelivery.toolContext, canMentionAll: true }
                  : originalDelivery.toolContext,
            }
          : latest;
      if (delivery.state === "cancelled") return;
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
      if (!verified.supportsGroupAttachments && delivery.toolContext?.attachmentIds?.length) {
        this.block(delivery, "原执行设备需要升级后才能接收本轮群附件。");
        return;
      }
      if (delivery.toolContext?.attachmentIds?.length) {
        const localAttachmentPaths = this.options.store.groupImages
          .sources(delivery.groupId, delivery.triggerMessageId)
          .flatMap((item) => {
            if (item.kind !== "workspace") return [];
            const {
              memberId,
              conversationId,
              scopeId,
              kind,
              path,
              sourceConversationId,
              sourceHostId,
              sourceInstanceId,
            } = item.reference;
            const source = ledger.member(memberId);
            if (
              !source?.remote ||
              source.departedAt ||
              source.conversationId !== conversationId ||
              source.remote.dataId !== remote.dataId ||
              source.remote.hostId !== remote.hostId ||
              source.remote.instanceId !== remote.instanceId ||
              (sourceConversationId && (sourceHostId !== remote.hostId || sourceInstanceId !== remote.instanceId))
            )
              return [];
            return [
              {
                id: item.id,
                bindingId: source.remote.bindingId,
                reference: { scopeId, kind, path, ...(sourceConversationId ? { sourceConversationId } : {}) },
              },
            ];
          });
        if (localAttachmentPaths.length)
          delivery = { ...delivery, toolContext: { ...delivery.toolContext, localAttachmentPaths } };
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
      if (latest.state === "cancelled") return;
      if (originalDelivery.state === "pending" && !journal) this.options.write(() => ledger.releaseRound(delivery.id));
      else if (journal) this.options.write(() => ledger.commitRound(delivery.id));
      this.block(
        latest,
        "远端群投递暂不可确认，请连接后只读核对；不会自动重发。",
        originalDelivery.state === "pending" && !journal
          ? ledger.member(latest.memberId)?.departedAt
            ? "cancelled"
            : "pending"
          : "unknown",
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
    const requests = execution.requests;
    delivery = {
      ...delivery,
      ...(requests
        ? {
            requests: {
              pendingInput: requests.pendingInput === true,
              answeredInput: requests.answeredInput === true,
              pendingApproval: requests.pendingApproval === true,
            },
          }
        : {}),
    };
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
