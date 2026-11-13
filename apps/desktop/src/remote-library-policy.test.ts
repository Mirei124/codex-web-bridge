import { it, expect } from "vitest";
import { remoteLibraryInput } from "./remote-library-policy.js";
const target = {
  hostId: "11111111-1111-4111-8111-111111111111",
  instanceId: "22222222-2222-4222-8222-222222222222",
  requestId: "33333333-3333-4333-8333-333333333333",
};
it("rejects generic capabilities and keeps omitted private edits omitted", () => {
  for (const kind of [
    "removeRemoteSkill",
    "removeRemoteMcp",
    "remoteKnowledgeDocument",
    "remoteAgentResources",
  ] as const)
    expect(() => remoteLibraryInput(target, kind)).toThrow();
  expect(() => remoteLibraryInput({ ...target, url: "http://host" }, "remoteSkills")).toThrow();
  expect(() =>
    remoteLibraryInput(
      {
        ...target,
        resourceId: target.hostId,
        patch: { name: "x", expectedRevision: 1, headers: { token: { nested: "secret" } } },
      },
      "updateRemoteMcp",
    ),
  ).toThrow();
  expect(
    remoteLibraryInput(
      { ...target, resourceId: target.hostId, patch: { name: "x", expectedRevision: 1 } },
      "updateRemoteMcp",
    ),
  ).toEqual({ ...target, resourceId: target.hostId, patch: { name: "x", expectedRevision: 1 } });
  expect(() =>
    remoteLibraryInput(
      { ...target, skill: { id: target.hostId, name: "x", sourceRoot: "/arbitrary" } },
      "createRemoteSkill",
    ),
  ).toThrow();
  expect(() =>
    remoteLibraryInput(
      { ...target, document: { id: target.hostId, text: "x", path: "/arbitrary" } },
      "createRemoteKnowledge",
    ),
  ).toThrow();
});

it("does not dispatch missing targets or unsupported fields across the main-process boundary", async () => {
  const { registerRemoteHandlers } = await import("./remote-handlers.js");
  const { vi } = await import("vitest");
  const actions = new Map<string, (value: unknown) => unknown>(),
    remove = vi.fn();
  registerRemoteHandlers(
    (channel, action) => actions.set(channel, action),
    { removeRemoteSkill: remove } as unknown as import("./runtime-host.js").RuntimeHost,
    async () => undefined,
  );
  expect(() => actions.get("workbench:remove-remote-skill")!(target)).toThrow();
  expect(() =>
    actions.get("workbench:remove-remote-skill")!({ ...target, resourceId: target.hostId, url: "http://other" }),
  ).toThrow();
  expect(remove).not.toHaveBeenCalled();
  await actions.get("workbench:remove-remote-skill")!({ ...target, resourceId: target.hostId });
  expect(remove).toHaveBeenCalledTimes(1);
});
