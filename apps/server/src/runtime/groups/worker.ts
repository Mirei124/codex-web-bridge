import { GroupAttachmentRelay, WorkspaceAttachmentSessions } from "./attachment-relay.js";
import { streamWorkspaceAttachment } from "./attachment-files.js";
import { groupAttachmentDenied } from "./attachment-access.js";
import { createHash } from "node:crypto";
import type {
  GroupWorkerBinding,
  GroupPathReference,
  GroupPublication,
  GroupHistoryResponse,
  StoredSteering,
  GroupWorkerBindingInput,
  GroupWorkerDelivery,
  GroupWorkerDeliveryInput,
} from "@cwb/runtime-core";
import type { WorkspaceService } from "../workspaces/service.js";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { checkToolContext, contextHash } from "./context.js";
import type { NativeGroupSteering } from "./interactions.js";
import type { GroupHistoryRelay } from "./history.js";
import { RuntimeServiceError } from "../service-errors.js";
export const groupInputHash = (input: string) => createHash("sha256").update(input).digest("hex");
interface Options {
  store: RuntimeStorage;
  history: GroupHistoryRelay;
  attachments?: GroupAttachmentRelay;
  workspaces: WorkspaceService;
  steer(input: NativeGroupSteering): Promise<StoredSteering>;
  assertWritable(): void;
  write<T>(operation: () => T): T;
  create(binding: GroupWorkerBinding): void;
  onCronBindingFrozen?(conversationId: string): void;
  admit(binding: GroupWorkerBinding, receipt: GroupWorkerDelivery, input: string): void;
}
/** Worker owns only bounded execution receipts; group routing remains on the local coordinator. */
export class GroupWorkerService {
  private readonly attachmentSources = new WorkspaceAttachmentSessions();
  constructor(private readonly options: Options) {}
  create(input: GroupWorkerBindingInput): GroupWorkerBinding {
    this.options.assertWritable();
    const old = this.options.store.groups.workerBinding(input.id);
    if (old) {
      for (const key of ["id", "coordinatorId", "groupId", "memberId", "agentId", "conversationId", "cwd"] as const)
        if (old[key] !== input[key]) throw new RuntimeServiceError("远端群绑定身份已存在但内容不同。", 409);
      return this.binding(input.id, input.coordinatorId);
    }
    const binding = { ...input, dataId: this.options.store.groups.identity() };
    this.options.create(binding);
    return binding;
  }
  binding(id: string, coordinatorId: string): GroupWorkerBinding {
    const binding = this.options.store.groups.workerBinding(id);
    if (!binding) throw new RuntimeServiceError("远端群绑定未找到，请核对；不会自动重建。", 404);
    if (binding.dataId !== this.options.store.groups.identity())
      throw new RuntimeServiceError("远端群绑定的数据身份不匹配。", 409);
    const conversation = this.options.store.conversations().find((value) => value.id === binding.conversationId);
    if (!conversation || conversation.agentId !== binding.agentId || conversation.cwd !== binding.cwd)
      throw new RuntimeServiceError("远端群绑定的会话目录或身份已变化。", 409);
    if (binding.coordinatorId !== coordinatorId) throw new RuntimeServiceError("远端群绑定不属于该协调器。", 409);
    return binding;
  }
  searchPaths(bindingId: string, coordinatorId: string, query: string) {
    const binding = this.binding(bindingId, coordinatorId);
    return this.options.workspaces.searchGroupPaths(binding, query);
  }
  validatePath(
    bindingId: string,
    coordinatorId: string,
    reference: Omit<GroupPathReference, "memberId" | "conversationId">,
  ) {
    const binding = this.binding(bindingId, coordinatorId);
    const source = reference.sourceConversationId ?? binding.conversationId;
    return this.options.workspaces.validateGroupPath(
      source,
      reference.scopeId,
      reference,
      reference.sourceConversationId ? undefined : binding,
    );
  }
  directAttachmentPath(
    groupId: string,
    coordinatorId: string,
    descriptor: import("@cwb/runtime-core").LocalGroupAttachmentPath,
  ) {
    const binding = this.binding(descriptor.bindingId, coordinatorId);
    if (binding.groupId !== groupId) throw groupAttachmentDenied();
    const reference = descriptor.reference;
    return this.options.workspaces.directGroupPath(
      reference.sourceConversationId ?? binding.conversationId,
      reference.scopeId,
      reference,
      reference.sourceConversationId ? undefined : binding,
    );
  }
  async openAttachmentSource(
    bindingId: string,
    coordinatorId: string,
    reference: Omit<GroupPathReference, "memberId" | "conversationId">,
  ) {
    this.binding(bindingId, coordinatorId);
    const validate = () => this.validatePath(bindingId, coordinatorId, reference);
    const original = await validate();
    async function* frames() {
      for await (const frame of streamWorkspaceAttachment(original.path, original.kind)) {
        if (frame.kind === "end" && (await validate()).path !== original.path) throw groupAttachmentDenied();
        yield frame;
      }
    }
    return this.attachmentSources.open(bindingId, frames());
  }
  attachmentSource(bindingId: string, coordinatorId: string, id: string, close = false) {
    this.binding(bindingId, coordinatorId);
    return close
      ? this.attachmentSources.close(bindingId, id).then(() => ({ closed: true }))
      : this.attachmentSources.read(bindingId, id);
  }
  receiveAttachment(bindingId: string, coordinatorId: string, id: string, input: unknown) {
    const binding = this.binding(bindingId, coordinatorId);
    return (
      this.options.attachments?.receive(bindingId, id, input, (request) => {
        const delivery = this.options.store.groups.workerDeliveryForExecution(request.executionId);
        const execution = this.options.store.execution(request.executionId);
        return (
          delivery?.bindingId === binding.id &&
          delivery.contextHash === request.contextHash &&
          execution?.conversationId === binding.conversationId &&
          execution.agentId === binding.agentId &&
          execution.status === "running" &&
          execution.attempts === request.attempt
        );
      }) ?? { received: false }
    );
  }
  freezeCron(bindingId: string, coordinatorId: string, departed: boolean) {
    this.options.assertWritable();
    const binding = this.binding(bindingId, coordinatorId);
    this.options.write(() =>
      this.options.store.cronTransaction(() =>
        this.options.store.pauseGroupConversationPlans(binding.conversationId, departed),
      ),
    );
    this.options.onCronBindingFrozen?.(binding.conversationId);
    return { frozen: true };
  }
  outbox(bindingId: string, coordinatorId: string) {
    const binding = this.binding(bindingId, coordinatorId),
      entries = this.options.store.groups.pendingOutbox(bindingId, 21);
    const pending = this.options.history.list(bindingId);
    const history = pending.length ? pending : undefined;
    const attachmentFetches = this.options.attachments?.list(bindingId);
    let count = 0;
    let size = Buffer.byteLength(
      JSON.stringify({ binding, entries: [], more: true, history, scheduled: [], attachmentFetches }),
    );
    const scheduled = [];
    for (const intent of this.options.store.pendingCronGroupIntents(binding.conversationId)) {
      const next = Buffer.byteLength(JSON.stringify(intent)) + 1;
      if (size + next > 1_500_000) break;
      scheduled.push(intent);
      size += next;
    }
    for (const entry of entries.slice(0, 20)) {
      size += Buffer.byteLength(JSON.stringify(entry)) + 1;
      if (size > 2_000_000) break;
      count++;
    }
    return {
      binding,
      entries: entries.slice(0, count),
      more: entries.length > count,
      ...(history ? { history } : {}),
      ...(attachmentFetches?.length ? { attachmentFetches } : {}),
      ...(scheduled.length ? { scheduled } : {}),
    };
  }
  async steer(bindingId: string, coordinatorId: string, deliveryId: string, input: NativeGroupSteering) {
    const delivery = this.delivery(bindingId, deliveryId, coordinatorId);
    if (delivery.executionId !== input.executionId || delivery.conversationId !== input.conversationId)
      throw new RuntimeServiceError("插话必须送入原群投递执行。", 409);
    return this.options.steer(input);
  }
  steering(bindingId: string, coordinatorId: string, deliveryId: string, id: string) {
    const delivery = this.delivery(bindingId, deliveryId, coordinatorId);
    const receipt = this.options.store.steeringById(id);
    return {
      receipt:
        receipt?.executionId === delivery.executionId && receipt.conversationId === delivery.conversationId
          ? receipt
          : null,
    };
  }
  resolveHistory(bindingId: string, coordinatorId: string, requestId: string, result: GroupHistoryResponse) {
    this.binding(bindingId, coordinatorId);
    return { received: this.options.history.resolve(bindingId, requestId, result) };
  }
  acknowledge(bindingId: string, coordinatorId: string, outboxId: string, publication?: GroupPublication) {
    this.options.assertWritable();
    this.binding(bindingId, coordinatorId);
    const entry = this.options.store.groups.outbox(outboxId);
    if (!entry || entry.bindingId !== bindingId || entry.coordinatorId !== coordinatorId)
      throw new RuntimeServiceError("群工具回执未找到。", 404);
    if (
      entry.publication &&
      publication &&
      (entry.publication.state !== publication.state ||
        (entry.publication.state === "rejected" &&
          publication.state === "rejected" &&
          entry.publication.reason !== publication.reason))
    )
      throw new RuntimeServiceError("原群发布回执已记录不同结果。", 409);
    return this.options.write(() => this.options.store.groups.acknowledgeOutbox(outboxId, publication));
  }
  deliver(bindingId: string, input: GroupWorkerDeliveryInput): GroupWorkerDelivery {
    this.options.assertWritable();
    const binding = this.binding(bindingId, input.coordinatorId);
    if (binding.groupId !== input.groupId || binding.memberId !== input.memberId || binding.dataId !== input.dataId)
      throw new RuntimeServiceError("远端群投递身份不匹配。", 409);
    if (Buffer.byteLength(input.input, "utf8") > 1_000_000 || !input.input.trim())
      throw new RuntimeServiceError("群投递正文为空或超过上限。", 400);
    checkToolContext(input.toolContext, binding);
    const old = this.options.store.groups.workerDelivery(input.id),
      inputHash = groupInputHash(input.input),
      frozenContextHash = contextHash(input.toolContext);
    if (old) {
      if (
        old.bindingId !== bindingId ||
        old.executionId !== input.executionId ||
        old.inputHash !== inputHash ||
        (old.contextHash ?? contextHash()) !== frozenContextHash
      )
        throw new RuntimeServiceError("群投递身份已存在但内容不同。", 409);
      return this.delivery(bindingId, input.id, input.coordinatorId);
    }
    const receipt: GroupWorkerDelivery = {
      id: input.id,
      bindingId,
      dataId: binding.dataId,
      coordinatorId: binding.coordinatorId,
      groupId: binding.groupId,
      memberId: binding.memberId,
      agentId: binding.agentId,
      conversationId: binding.conversationId,
      executionId: input.executionId,
      inputHash,
      contextHash: frozenContextHash,
      ...(input.toolContext ? { toolContext: input.toolContext } : {}),
    };
    this.options.admit(binding, receipt, input.input);
    return this.delivery(bindingId, input.id, input.coordinatorId);
  }
  delivery(bindingId: string, id: string, coordinatorId: string): GroupWorkerDelivery {
    this.binding(bindingId, coordinatorId);
    const receipt = this.options.store.groups.workerDelivery(id);
    if (!receipt) throw new RuntimeServiceError("远端群投递回执未找到；未知请求不会自动重发。", 404);
    if (receipt.bindingId !== bindingId || receipt.coordinatorId !== coordinatorId)
      throw new RuntimeServiceError("群投递回执身份不匹配。", 409);
    const execution = this.options.store.execution(receipt.executionId);
    if (
      !execution ||
      execution.conversationId !== receipt.conversationId ||
      execution.agentId !== receipt.agentId ||
      groupInputHash(execution.input) !== receipt.inputHash ||
      (receipt.contextHash ?? contextHash()) !== contextHash(receipt.toolContext)
    )
      throw new RuntimeServiceError("群投递执行账本不一致，请核对。", 409);
    return {
      ...receipt,
      execution: {
        id: execution.id,
        conversationId: execution.conversationId,
        agentId: execution.agentId,
        status: execution.status,
        attempts: execution.attempts,
        requests: this.options.store.groupRequestActivity(execution.id),
        output: execution.output,
        error: execution.error,
      },
    };
  }
}
