import type { CreateGroupInput, GroupMember, GroupWorkerBinding } from "@cwb/runtime-core";
import { randomUUID } from "node:crypto";
import type { RemoteHostService } from "../remotes/service.js";
import { RemoteError } from "../remotes/types.js";
import { requestHash } from "../remotes/runtime-actions.js";
import { RuntimeServiceError } from "../service-errors.js";

type RemoteMember = NonNullable<CreateGroupInput["remoteMembers"]>[number];
type Prepared = { member: GroupMember; input: RemoteMember; binding?: GroupWorkerBinding };

export async function prepareGroupWorkers({
  remotes,
  input,
  members,
  coordinatorId,
  assertWritable,
}: {
  remotes: RemoteHostService;
  input: CreateGroupInput;
  members: readonly GroupMember[];
  coordinatorId: string;
  assertWritable(): void;
}) {
  const ready: Prepared[] = [];
  const hosts = new Map<string, Awaited<ReturnType<RemoteHostService["runtimeSnapshot"]>>>();
  const verify = (entry: Prepared, receipt: GroupWorkerBinding) => {
    const { member, input } = entry;
    if (
      receipt.id !== member.id ||
      receipt.coordinatorId !== coordinatorId ||
      receipt.groupId !== member.groupId ||
      receipt.memberId !== member.id ||
      receipt.agentId !== member.agentId ||
      receipt.conversationId !== member.conversationId ||
      receipt.cwd !== input.cwd
    )
      throw new RuntimeServiceError("原 Worker 准备记录与成员身份或目录不一致。", 409);
    return receipt;
  };
  for (const source of input.remoteMembers ?? []) {
    const key = JSON.stringify([source.hostId, source.instanceId]);
    let view = hosts.get(key);
    if (!view) {
      view = await remotes.runtimeSnapshot(source.hostId, source.instanceId);
      hosts.set(key, view);
    }
    const agents = view.snapshot.agents as { id: string; archived?: boolean }[];
    if (!agents.some((agent) => agent.id === source.agentId && !agent.archived))
      throw new RuntimeServiceError("所选 Worker Agent 已归档或不可用。", 409);
    const member = members.find((entry) => entry.id === source.id)!;
    const entry = { member, input: source };
    let binding: GroupWorkerBinding | undefined;
    try {
      binding = await remotes.groupBinding(source.hostId, source.instanceId, member.id, coordinatorId);
    } catch (error) {
      if (!(error instanceof RemoteError) || error.statusCode !== 404) throw error;
    }
    if (binding) verify(entry, binding);
    else if (remotes.selectedGroupDirectory(source.hostId, source.instanceId, source.selectionId) !== source.cwd)
      throw new RuntimeServiceError("Worker 目录授权与当前选定目录不一致。", 409);
    ready.push({ ...entry, binding });
  }
  const completed: GroupMember[] = [];
  for (const entry of ready) {
    const { member, input: source } = entry;
    assertWritable();
    const setupRequestId = randomUUID();
    const reference = {
      id: member.id,
      coordinatorId,
      groupId: member.groupId,
      memberId: member.id,
      agentId: member.agentId,
      conversationId: member.conversationId,
      selectionId: source.selectionId,
    };
    let binding = entry.binding;
    if (!binding) {
      try {
        const result = await remotes.mutateRuntime(
          source.hostId,
          source.instanceId,
          setupRequestId,
          "createGroupBinding",
          { binding: reference },
          undefined,
          assertWritable,
        );
        if (result.operation.state === "accepted") binding = result.result as GroupWorkerBinding | undefined;
      } catch (error) {
        if (!(error instanceof RemoteError)) throw error;
      }
      if (!binding) {
        try {
          binding = await remotes.groupBinding(source.hostId, source.instanceId, member.id, coordinatorId);
        } catch {
          throw new RuntimeServiceError("创建失败：未能确认 Worker 成员。请检查原设备和工作目录后重试。", 409);
        }
      }
    }
    verify(entry, binding);
    completed.push({
      ...member,
      remote: {
        hostId: source.hostId,
        instanceId: source.instanceId,
        cwd: source.cwd,
        bindingId: member.id,
        coordinatorId,
        setupRequestId,
        setupIntentHash: requestHash(source),
        dataId: binding.dataId,
        state: "ready",
      },
    });
  }
  if (
    new Set(completed.map(({ remote, agentId }) => JSON.stringify([remote!.dataId, agentId]))).size !== completed.length
  )
    throw new RuntimeServiceError("同一 Worker Agent 不能通过不同设备登记重复加入。", 409);
  for (const { remote } of completed) {
    const state = remotes.state(remote!.hostId);
    if (state.phase !== "connected" || state.runtime?.instanceId !== remote!.instanceId)
      throw new RuntimeServiceError("创建失败：原 Worker 连接已变化。", 409);
  }
  return completed;
}
