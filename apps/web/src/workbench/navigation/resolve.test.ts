import { expect, it } from "vitest";
import { resolveRoute } from "./resolve";
import { emptySnapshot, makeBridge } from "../test-bridge";
it("separates private, group-member and remote conversation identity", async () => {
  const snapshot = {
    ...emptySnapshot(),
    agents: [{ id: "a", engine: "codex" }],
    conversations: [
      { id: "private", agentId: "a", cwd: "/tmp" },
      {
        id: "member",
        agentId: "a",
        cwd: "/tmp",
        purpose: { kind: "group-member" as const, groupId: "g", memberId: "m" },
      },
    ],
  };
  const { bridge } = makeBridge(snapshot);
  const input = { bridge, snapshot, clientKind: "dashboard" as const };
  expect(await resolveRoute({ kind: "conversation", conversationId: "private" }, input)).toBeDefined();
  expect(await resolveRoute({ kind: "conversation", conversationId: "member" }, input)).toBeUndefined();
  expect(await resolveRoute({ kind: "conversation", conversationId: "missing" }, input)).toBeUndefined();
  expect(await resolveRoute({ kind: "local-server" }, input)).toBeUndefined();
  expect(bridge.createConversation).not.toHaveBeenCalled();
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
});
it("proves a missing project/group/host from a successful read, never from a network failure", async () => {
  const { bridge } = makeBridge();
  const input = { bridge, snapshot: emptySnapshot(), clientKind: "electron" as const };
  expect(await resolveRoute({ kind: "project", projectId: "missing" }, input)).toBeUndefined();
  expect(await resolveRoute({ kind: "groups", groupId: "missing" }, input)).toBeUndefined();
  expect(await resolveRoute({ kind: "devices", hostId: "missing" }, input)).toBeUndefined();
  bridge.projects.mockRejectedValue(Error("offline"));
  await expect(resolveRoute({ kind: "project", projectId: "missing" }, input)).rejects.toThrow("offline");
});
it("does not classify an entity as missing before initial snapshot data arrives", async () => {
  const { bridge } = makeBridge();
  await expect(
    resolveRoute({ kind: "conversation", conversationId: "c" }, { bridge, clientKind: "electron" }),
  ).rejects.toThrow("Workspace not loaded");
  expect(await resolveRoute({ kind: "local-server" }, { bridge, clientKind: "electron" })).toEqual({
    kind: "local-server",
  });
});
