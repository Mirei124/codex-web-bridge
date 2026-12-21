import { expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { Conversation, Project } from "@cwb/runtime-core";
import { deriveNavigationLists, initialNavigationFilters, projectFilterKey, projectGroupKey } from "./filters";
import { useNavigationFilters } from "./use-filters";
const projects: Project[] = [
  { id: "p", name: "Project A", cwd: "/a", archived: false, revision: 1 },
  { id: "q", name: "Project B", cwd: "/b", group: "未分组", archived: false, revision: 1 },
  { id: "r", name: "Archived", cwd: "/r", group: "Work", archived: true, revision: 1 },
];
const conversations: Conversation[] = [
  { id: "one", agentId: "a", cwd: "/a", projectId: "p", title: "First" },
  { id: "two", agentId: "b", cwd: "/b", projectId: "q", title: "Second" },
  { id: "three", agentId: "b", cwd: "/c", title: "Private" },
  { id: "four", agentId: "a", cwd: "/r", projectId: "r", title: "Archived project conversation" },
  { id: "dedicated", agentId: "a", cwd: "/g", purpose: { kind: "group-member", groupId: "g", memberId: "m" } },
];
const source = {
  snapshot: {
    agents: [
      { id: "a", engine: "codex" },
      { id: "b", engine: "claude" },
    ],
    conversations,
  },
  projects,
  connected: true,
};
it("defaults to all accessible ordinary conversations across Agents/projects while keeping project archive hiding", () => {
  const view = deriveNavigationLists(source, initialNavigationFilters());
  expect(view.conversations.map((x) => x.id)).toEqual(["one", "two", "three", "four"]);
  expect(view.projects.map((x) => x.id)).toEqual(["p", "q"]);
  expect(view.availability).toBe("ready");
});
it("applies only explicit conversation Agent/project/search choices and retains ordinary-only isolation", () => {
  const filters = initialNavigationFilters();
  expect(deriveNavigationLists(source, { ...filters, agentIds: ["b"] }).conversations.map((x) => x.id)).toEqual([
    "two",
    "three",
  ]);
  expect(
    deriveNavigationLists(source, { ...filters, projectIds: [projectFilterKey("p")] }).conversations.map((x) => x.id),
  ).toEqual(["one"]);
  expect(
    deriveNavigationLists(source, { ...filters, projectIds: [projectFilterKey(undefined)] }).conversations.map(
      (x) => x.id,
    ),
  ).toEqual(["three"]);
  expect(deriveNavigationLists(source, { ...filters, search: " SECOND " }).conversations.map((x) => x.id)).toEqual([
    "two",
  ]);
  expect(deriveNavigationLists(source, { ...filters, agentIds: ["missing"] }).conversations).toEqual([]);
  expect(source.snapshot.conversations).toHaveLength(5);
});
it("distinguishes missing groups from a literal 未分组 and explicitly filters archive status", () => {
  const filters = initialNavigationFilters(),
    view = deriveNavigationLists(source, filters);
  expect(view.projectGroups).toHaveLength(2);
  expect(projectGroupKey(undefined)).not.toBe(projectGroupKey("未分组"));
  expect(
    deriveNavigationLists(source, { ...filters, projectGroups: [projectGroupKey(undefined)] }).projects.map(
      (x) => x.id,
    ),
  ).toEqual(["p"]);
  expect(
    deriveNavigationLists(source, { ...filters, projectGroups: [projectGroupKey("未分组")] }).projects.map((x) => x.id),
  ).toEqual(["q"]);
  expect(
    deriveNavigationLists(source, { ...filters, projectStatuses: ["archived"] }).projects.map((x) => x.id),
  ).toEqual(["r"]);
  expect(deriveNavigationLists(source, { ...filters, projectStatuses: ["active", "archived"] }).projects).toHaveLength(
    3,
  );
});
it("does not invent empty or cross-device snapshots when a remote device has not loaded", () => {
  const filters = initialNavigationFilters();
  expect(deriveNavigationLists({ projects: [], connected: true }, filters).availability).toBe("not-loaded");
  expect(deriveNavigationLists({ projects: [], connected: true, loading: true }, filters).availability).toBe("loading");
  expect(deriveNavigationLists({ projects: [], connected: false }, filters).availability).toBe("offline");
  const remote = deriveNavigationLists(
    {
      snapshot: { agents: [], conversations: [{ id: "one", agentId: "remote", cwd: "/remote", title: "Remote only" }] },
      projects: [],
      connected: true,
    },
    filters,
  );
  expect(remote.conversations.map((x) => x.title)).toEqual(["Remote only"]);
});
it("keeps presentation choices across route-only rerenders and isolates another device generation", () => {
  const hook = renderHook(
    ({ scope, route }) => {
      void route;
      return useNavigationFilters(scope);
    },
    { initialProps: { scope: "primary:one", route: "welcome" } },
  );
  act(() => hook.result.current.updateFilters({ agentIds: ["b"], projectIds: [projectFilterKey(undefined)] }));
  hook.rerender({ scope: "primary:one", route: "conversation:one" });
  expect(hook.result.current.filters.agentIds).toEqual(["b"]);
  expect(hook.result.current.filters.projectIds).toEqual([projectFilterKey(undefined)]);
  hook.rerender({ scope: "remote:one", route: "devices" });
  expect(hook.result.current.filters).toEqual(initialNavigationFilters());
  hook.rerender({ scope: "primary:one", route: "welcome" });
  expect(hook.result.current.filters).toEqual(initialNavigationFilters());
  hook.rerender({ scope: "remote:one", route: "devices" });
  act(() => hook.result.current.updateFilters({ search: "Remote" }));
  expect(hook.result.current.filters.agentIds).toEqual([]);
});
