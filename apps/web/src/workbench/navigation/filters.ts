import type { RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { Project } from "@cwb/runtime-core";
import { recentConversations } from "./conversation-status";

export interface NavigationFilters {
  search: string;
  agentIds: string[];
  projectIds: string[];
  projectGroups: string[];
  projectStatuses: string[];
}
export const initialNavigationFilters = (): NavigationFilters => ({
  search: "",
  agentIds: [],
  projectIds: [],
  projectGroups: [],
  projectStatuses: ["active"],
});
export const projectFilterKey = (id: string | undefined) =>
  JSON.stringify(id === undefined ? ["none"] : ["project", id]);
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
      (!filters.projectStatuses.length || filters.projectStatuses.includes(project.archived ? "archived" : "active")) &&
      (!filters.projectGroups.length || filters.projectGroups.includes(projectGroupKey(project.group))),
  );
  const conversations = (source.snapshot?.conversations ?? []).filter(
    (conversation) =>
      !conversation.purpose &&
      matches(conversation.title ?? "会话") &&
      (!filters.agentIds.length || filters.agentIds.includes(conversation.agentId)) &&
      (!filters.projectIds.length || filters.projectIds.includes(projectFilterKey(conversation.projectId))),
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
