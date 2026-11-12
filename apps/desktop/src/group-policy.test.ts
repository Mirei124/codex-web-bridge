import { describe, expect, it } from "vitest";
import {
  createGroupInput,
  groupMessageInput,
  groupPauseInput,
  groupRoutingInput,
  remoteGroupMemberInput,
  groupMemberInput,
} from "./group-policy.js";
const group = {
  id: "g",
  name: "协作",
  members: [{ id: "m", agentId: "a", conversationId: "group-conversation", cwd: "/picked/project" }],
};
const expect400 = (action: () => unknown) => {
  try {
    action();
    throw new Error("Expected rejection");
  } catch (error) {
    expect(error).toMatchObject({ statusCode: 400 });
  }
};
describe("fixed group desktop policies", () => {
  it("requires picked local directories and new explicit member identities without author or URL escape hatches", () => {
    expect(createGroupInput(group, new Set(["/picked/project"]))).toEqual(group);
    expect(createGroupInput({ ...group, members: [] }, new Set())).toMatchObject({ members: [] });
    for (const value of [
      group,
      { ...group, url: "http://arbitrary" },
      { ...group, members: [{ ...group.members[0], author: "member" }] },
    ])
      expect400(() => createGroupInput(value, new Set()));
    expect400(() =>
      createGroupInput(
        { ...group, members: [group.members[0], { ...group.members[0], id: "other" }] },
        new Set(["/picked/project"]),
      ),
    );
  });
  it("sends explicit IDs only, validates budgets/CAS fields and rejects forged output or free parameters", () => {
    const input = { groupId: "g", id: "stable", text: "正文@不是路由", mentions: ["m"] };
    expect(groupMessageInput(input)).toEqual(input);
    expect400(() => groupMessageInput({ ...input, author: "member" }));
    expect400(() => groupMessageInput({ ...input, mentions: ["m", "m"] }));
    expect400(() => groupMessageInput({ ...input, text: "中".repeat(400000) }));
    expect400(() => groupPauseInput({ groupId: "g", expectedRevision: 0, paused: true }));
    expect(groupPauseInput({ groupId: "g", expectedRevision: 1, paused: false })).toMatchObject({ paused: false });
    expect(
      groupRoutingInput({ groupId: "g", expectedRevision: 1, mode: "assistant", assistantMemberId: "m" }),
    ).toMatchObject({ assistantMemberId: "m" });
    expect400(() => groupRoutingInput({ groupId: "g", expectedRevision: 1, mode: "mentions", assistantMemberId: "m" }));
    expect400(() => groupMemberInput({ groupId: "g", memberId: "m", replay: true }));
  });
  it("binds a selected remote directory grant to host/instance and expiry", () => {
    const hostId = "00000000-0000-4000-8000-000000000001",
      instanceId = "00000000-0000-4000-8000-000000000002",
      selectionId = "00000000-0000-4000-8000-000000000003",
      input = {
        groupId: "g",
        id: "remote",
        hostId,
        instanceId,
        agentId: "a",
        conversationId: "remote-conversation",
        selectionId,
      },
      selection = {
        selectionId,
        hostId,
        instanceId,
        path: "/remote/project",
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      };
    expect(remoteGroupMemberInput(input, new Map([[selectionId, selection]]))).toEqual(input);
    expect400(() => remoteGroupMemberInput(input, new Map()));
    expect400(() => remoteGroupMemberInput({ ...input, hostId: instanceId }, new Map([[selectionId, selection]])));
    expect400(() => remoteGroupMemberInput({ ...input, instanceId: hostId }, new Map([[selectionId, selection]])));
    expect400(() => remoteGroupMemberInput(input, new Map([[selectionId, { ...selection, expiresAt: "2000-01-01" }]])));
  });
});
