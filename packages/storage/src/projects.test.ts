import { describe, expect, it } from "vitest";
import type { ProjectMutation } from "@cwb/runtime-core";
import { RuntimeStorage } from "./runtime.js";
const initial: ProjectMutation = {
  requestId: "create",
  projectId: "p",
  kind: "create",
  requestHash: "hash",
  state: "applied",
  project: { id: "p", name: "Project", cwd: "/tmp", archived: false, revision: 1 },
};
describe("project event and receipt transactions", () => {
  it("rolls a project update back when the unique receipt cannot commit", () => {
    const store = new RuntimeStorage(":memory:");
    try {
      store.projects.apply(initial);
      const cursor = store.latestSequence();
      expect(() =>
        store.projects.apply({
          ...initial,
          kind: "update",
          project: { ...initial.project, revision: 2, archived: true },
        }),
      ).toThrow();
      expect(store.projects.get("p")).toEqual(initial.project);
      expect(store.projects.receipt("create")).toEqual(initial);
      expect(store.eventsAfter(cursor)).toEqual([]);
    } finally {
      store.close();
    }
  });
  it("rejects a stale revision atomically and retains the original historical receipt", () => {
    const store = new RuntimeStorage(":memory:");
    try {
      store.projects.apply(initial);
      const update: ProjectMutation = {
        ...initial,
        requestId: "update",
        kind: "update",
        project: { ...initial.project, revision: 2, name: "Renamed" },
      };
      store.projects.apply(update);
      const cursor = store.latestSequence();
      expect(() => store.projects.apply({ ...update, requestId: "stale" })).toThrow("revision");
      expect(store.projects.receipt("stale")).toBeUndefined();
      expect(store.projects.receipt("create")?.project.name).toBe("Project");
      expect(store.projects.get("p")?.name).toBe("Renamed");
      expect(store.eventsAfter(cursor)).toEqual([]);
    } finally {
      store.close();
    }
  });
});
