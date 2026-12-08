import type { RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { Project } from "@cwb/runtime-core";
import { recentConversations } from "./conversation-status";

export type ProjectFilter = { kind: "all" } | { kind: "none" } | { kind: "project"; id: string };
export type ProjectGroupFilter = { kind: "all" } | { kind: "none" } | { kind: "group"; name: string };
export interface NavigationFilters {
  search: string;
  agentId: string | null;
  project: ProjectFilter;
  projectGroup: ProjectGroupFilter;
  projectStatus: "active" | "archived" | "all";
}
export const initialNavigationFilters = (): NavigationFilters => ({
  search: "",
  agentId: null,
  project: { kind: "all" },
  projectGroup: { kind: "all" },
  projectStatus: "active",
});
/** The tuple tags keep a missing group distinct from every real user-supplied group name. */
export const projectGroupKey = (name: string | undefined) =>
  JSON.stringify(name === undefined ? ["none"] : ["group", name]);
export function groupNavigationProjects(projects: readonly Project[]) {
  const groups = new Map<string | undefined, Project[]>();
  for (const project of projects) {
    const values = groups.get(project.group) ?? [];
    values.push(project);
    groups.set(project.group, values);
  }
  return [...groups].map(([name, projects]) => ({ key: projectGroupKey(name), name, projects }));
}

/** Only project one supplied execution device. Route context never supplies implicit filters. */
export function deriveNavigationLists(
  source: {
    snapshot?: Pick<RuntimeSnapshot, "agents" | "conversations">;
    projects: readonly Project[];
    connected: boolean;
    loading?: boolean;
  },
  filters: NavigationFilters,
) {
  const search = filters.search.trim().toLocaleLowerCase();
  const matches = (title: string) => title.toLocaleLowerCase().includes(search);
  const projects = source.projects.filter(
    (project) =>
      matches(project.name) &&
      (filters.projectStatus === "all" ||
        (filters.projectStatus === "archived" ? project.archived : !project.archived)) &&
      (filters.projectGroup.kind === "all" ||
        (filters.projectGroup.kind === "none"
          ? project.group === undefined
          : project.group === filters.projectGroup.name)),
  );
  const conversations = (source.snapshot?.conversations ?? []).filter(
    (conversation) =>
      !conversation.purpose &&
      matches(conversation.title ?? "会话") &&
      (filters.agentId === null || conversation.agentId === filters.agentId) &&
      (filters.project.kind === "all" ||
        (filters.project.kind === "none"
          ? conversation.projectId === undefined
          : conversation.projectId === filters.project.id)),
  );
  const availability = !source.connected
    ? "offline"
    : source.snapshot
      ? "ready"
      : source.loading
        ? "loading"
        : "not-loaded";
  return {
    projects,
    projectGroups: groupNavigationProjects(projects),
    conversations: recentConversations(conversations),
    availability,
    search,
  };
}
