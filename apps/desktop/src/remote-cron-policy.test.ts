import { it, expect, vi } from "vitest";
import { registerRemoteHandlers } from "./remote-handlers.js";
const target = {
  hostId: "11111111-1111-4111-8111-111111111111",
  instanceId: "22222222-2222-4222-8222-222222222222",
  requestId: "33333333-3333-4333-8333-333333333333",
};
it("rejects missing Cron targets and unsupported nested fields before IPC dispatch", () => {
  const handlers = new Map<string, (v: unknown) => unknown>(),
    remove = vi.fn(),
    create = vi.fn(),
    run = vi.fn();
  registerRemoteHandlers(
    (name, action) => handlers.set(name, action),
    {
      removeRemoteCronPlan: remove,
      createRemoteCronPlan: create,
      runRemoteCronPlan: run,
    } as unknown as import("./runtime-host.js").RuntimeHost,
    async () => undefined,
  );
  const removeAction = handlers.get("workbench:remove-remote-cron-plan")!;
  for (const input of [target, { ...target, planId: "x", url: "/any" }]) expect(() => removeAction(input)).toThrow();
  expect(remove).not.toHaveBeenCalled();
  expect(() =>
    handlers.get("workbench:create-remote-cron-plan")!({
      ...target,
      plan: { id: "p", name: "p", expression: "* * * * *", conversationId: "c", input: "x", timezone: "UTC" },
    }),
  ).toThrow();
  expect(create).not.toHaveBeenCalled();
  expect(() => handlers.get("workbench:run-remote-cron-plan")!({ ...target, planId: "p" })).toThrow();
  expect(run).not.toHaveBeenCalled();
  removeAction({ ...target, planId: "p" });
  expect(remove).toHaveBeenCalledWith({ ...target, planId: "p" });
});
