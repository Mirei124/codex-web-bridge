import { createHash } from "node:crypto";
import type {
  GroupWorkerBinding,
  GroupWorkerBindingInput,
  GroupWorkerDelivery,
  GroupWorkerDeliveryInput,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeServiceError } from "../service-errors.js";
export const groupInputHash = (input: string) => createHash("sha256").update(input).digest("hex");
interface Options {
  store: RuntimeStorage;
  assertWritable(): void;
  create(binding: GroupWorkerBinding): void;
  admit(binding: GroupWorkerBinding, receipt: GroupWorkerDelivery, input: string): void;
}
/** Worker owns only bounded execution receipts; group routing remains on the local coordinator. */
export class GroupWorkerService {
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
  deliver(bindingId: string, input: GroupWorkerDeliveryInput): GroupWorkerDelivery {
    this.options.assertWritable();
    const binding = this.binding(bindingId, input.coordinatorId);
    if (binding.groupId !== input.groupId || binding.memberId !== input.memberId || binding.dataId !== input.dataId)
      throw new RuntimeServiceError("远端群投递身份不匹配。", 409);
    if (Buffer.byteLength(input.input, "utf8") > 1_000_000 || !input.input.trim())
      throw new RuntimeServiceError("群投递正文为空或超过上限。", 400);
    const old = this.options.store.groups.workerDelivery(input.id),
      inputHash = groupInputHash(input.input);
    if (old) {
      if (old.bindingId !== bindingId || old.executionId !== input.executionId || old.inputHash !== inputHash)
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
      groupInputHash(execution.input) !== receipt.inputHash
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
        output: execution.output,
        error: execution.error,
      },
    };
  }
}
