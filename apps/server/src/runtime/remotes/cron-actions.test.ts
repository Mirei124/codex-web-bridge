import { it, expect } from "vitest";
import { cronNativeAction, cronSnapshotReply, cronManualReceiptReply } from "./cron-actions.js";
const action = { type: "agent.message", payload: { conversationId: "conversation", input: "literal word body" } };
const date = "2026-11-13T00:00:00.000Z";
const plan = {
  id: "plan",
  name: "word",
  expression: "* * * * *",
  action,
  revision: 1,
  enabled: true,
  createdAt: date,
  updatedAt: date,
  nextDue: date,
  cursorTimezone: "Asia/Hong_Kong",
};
it("rejects unsupported input before mapping and classifies malformed upstream DTOs as 502", () => {
  for (const input of [
    { plan: { ...plan, timezone: "UTC" } },
    {
      plan: {
        id: "plan",
        name: "x",
        expression: "* * * * *",
        action: { ...action, payload: { ...action.payload, secret: "x" } },
      },
    },
  ])
    expect(() => cronNativeAction("createCronPlan", input)).toThrow(expect.objectContaining({ statusCode: 400 }));
  expect(cronNativeAction("removeCronPlan", {}, "plan")).toEqual({
    path: "/cron/plans/plan",
    target: "plan",
    body: undefined,
    method: "DELETE",
  });
  const snapshot = { timezone: "Asia/Hong_Kong", ready: true, plans: [plan], runs: [] };
  expect(cronSnapshotReply(snapshot).plans[0]?.action).toEqual(action);
  for (const value of [
    { ...snapshot, secret: "x" },
    { ...snapshot, plans: [{ ...plan, action: { ...action, payload: { ...action.payload, secret: "x" } } }] },
    { ...snapshot, plans: [{ ...plan, nextDue: "no date" }] },
  ])
    expect(() => cronSnapshotReply(value)).toThrow(expect.objectContaining({ statusCode: 502 }));
  expect(() =>
    cronManualReceiptReply({ state: "not_found", planId: "other", requestId: "request" }, "plan", "request"),
  ).toThrow(expect.objectContaining({ statusCode: 502 }));
});
