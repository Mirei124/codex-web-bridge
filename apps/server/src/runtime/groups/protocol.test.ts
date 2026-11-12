import { expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { validNativeResult } from "../remotes/runtime-actions.js";
it("rejects malformed worker receipts before they can enter group projection", () => {
  const receipt = {
    id: "d",
    dataId: randomUUID(),
    bindingId: "b",
    coordinatorId: "owner",
    groupId: "g",
    memberId: "m",
    agentId: "a",
    conversationId: "c",
    executionId: "e",
    inputHash: "a".repeat(64),
    execution: { id: "e", agentId: "a", conversationId: "c", status: "completed", attempts: 1, output: "ok" },
  };
  expect(validNativeResult("deliverGroup", "d", receipt)).toBe(true);
  for (const bad of [
    { agentId: "wrong" },
    { conversationId: "wrong" },
    { status: "invented" },
    { attempts: -1 },
    { output: { secret: "bad" } },
  ])
    expect(validNativeResult("deliverGroup", "d", { ...receipt, execution: { ...receipt.execution, ...bad } })).toBe(
      false,
    );
  expect(
    validNativeResult("createGroupBinding", "b", {
      id: "b",
      dataId: randomUUID(),
      coordinatorId: "owner",
      groupId: "g",
      memberId: "m",
      agentId: "a",
      conversationId: "c",
      cwd: "relative",
    }),
  ).toBe(false);
});
