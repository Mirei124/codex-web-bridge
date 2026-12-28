import type { GroupSnapshot } from "@cwb/runtime-core";
import { expect, it } from "vitest";
import { emptySnapshot, makeBridge } from "../../test-bridge";
import { notificationTargets } from "./events";
import { allowedGroupCompletions } from "./group-completions";
import { primaryPendingSource, workerPendingSource } from "../pending/target";

const owner = "primary";
const worker = { hostId: "worker", instanceId: "original" };
const group = { id: "g", name: "测试群", mode: "mentions" as const, revision: 1, paused: false };
const snapshot = (target = worker, member = "member") => {
  const conversationId = "group-conversation";
  const source = {
    ...emptySnapshot(),
    conversations: [
      {
        id: conversationId,
        agentId: "agent",
        cwd: "/fixture",
        purpose: { kind: "group-worker" as const, groupId: group.id, memberId: member },
      },
    ],
    executions: [
      {
        id: "completion",
        agentId: "agent",
        conversationId,
        input: "private",
        status: "completed" as const,
        attempts: 1,
      },
    ],
  };
  return notificationTargets({
    id: workerPendingSource(owner, target.hostId, target.instanceId),
    label: "Worker",
    target,
    snapshot: source,
  })[0]!;
};
const groupSnapshot = (hostId = worker.hostId, instanceId = worker.instanceId, memberId = "member"): GroupSnapshot => ({
  group,
  messages: [],
  deliveries: [],
  members: [
    {
      id: memberId,
      groupId: group.id,
      agentId: "agent",
      conversationId: "group-conversation",
      completedThrough: 0,
      remote: {
        hostId,
        instanceId,
        bindingId: "binding",
        setupRequestId: "r",
        setupIntentHash: "h",
        coordinatorId: "coordinator",
        cwd: "/fixture",
        state: "ready",
      },
    },
  ],
  capabilities: { localMentions: true, crossDevice: true, memberTools: true, automaticRouting: true },
});
const sidebar = () => ({
  group,
  preferences: { muted: true, pinned: false, archived: true, readThrough: 0 },
  members: [],
  unread: 2,
  pending: true,
  running: false,
});

it("checks a muted Worker candidate once for the coordinator's exact conversation and binding", async () => {
  const { bridge } = makeBridge();
  bridge.groupSidebar.mockResolvedValue([sidebar()]);
  bridge.groupSnapshot.mockResolvedValue(groupSnapshot());
  const same = snapshot();
  const unrelated = snapshot(worker, "other-member");
  const reconnect = snapshot({ ...worker, instanceId: "changed" });
  expect(await allowedGroupCompletions(bridge, [same, unrelated, reconnect])).toEqual([unrelated]);
  expect(bridge.groupSidebar).toHaveBeenCalledTimes(1);
  expect(bridge.groupSnapshot).toHaveBeenCalledExactlyOnceWith("g");
  bridge.groupSnapshot.mockRejectedValueOnce(Error("offline"));
  expect(await allowedGroupCompletions(bridge, [same])).toEqual([]);
});

it("does not apply a coordinator mute to a Worker opened directly as the primary", () => {
  const target = notificationTargets({
    id: primaryPendingSource("worker-as-primary"),
    label: "Worker as primary",
    snapshot: {
      ...emptySnapshot(),
      conversations: [
        {
          id: "c",
          agentId: "agent",
          cwd: "/fixture",
          purpose: { kind: "group-worker", groupId: "g", memberId: "member" },
        },
      ],
      executions: [
        { id: "e", agentId: "agent", conversationId: "c", input: "private", status: "completed", attempts: 1 },
      ],
    },
  })[0];
  expect(target?.kind).toBe("completed");
  expect(target?.groupCompletion).toBeUndefined();
});
