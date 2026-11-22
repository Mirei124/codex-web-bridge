import Button from "@douyinfe/semi-ui/lib/es/button";
import Tag from "@douyinfe/semi-ui/lib/es/tag";
import type { Agent, Project } from "@cwb/runtime-core";
import type { NavigationFilters } from "./filters";
export function NavigationFilterSummary({
  filters,
  updateFilters,
  resetFilters,
  agents,
  projects: navigationSourceProjects,
  scopeLabel,
  scope = "all",
}: {
  filters: NavigationFilters;
  updateFilters(patch: Partial<NavigationFilters>): void;
  resetFilters(): void;
  agents: readonly Agent[];
  projects: readonly Project[];
  scopeLabel: string;
  scope?: "all" | "conversations" | "projects";
}) {
  const search = filters.search.trim(),
    navigationSearch = filters.search;
  const setNavigationSearch = (search: string) => updateFilters({ search });
  const conversationFiltered = !!search || filters.agentId !== null || filters.project.kind !== "all";
  const filtered =
    !!search ||
    (scope !== "projects" && conversationFiltered) ||
    (scope !== "conversations" && (filters.projectGroup.kind !== "all" || filters.projectStatus !== "active"));
  return (
    <div className="navigation-filter-summary" role="group" aria-label="当前列表筛选">
      <p>
        {scope === "projects" ? "项目列表" : conversationFiltered ? "会话已筛选" : "全部会话"} · {scopeLabel}
      </p>
      {scope !== "projects" && filters.agentId !== null && (
        <Tag closable onClose={() => updateFilters({ agentId: null })}>
          会话 Agent：{agents.find((value) => value.id === filters.agentId)?.name ?? filters.agentId}
        </Tag>
      )}
      {scope !== "projects" && filters.project.kind !== "all" && (
        <Tag closable onClose={() => updateFilters({ project: { kind: "all" } })}>
          会话项目：
          {filters.project.kind === "none"
            ? "无项目"
            : (navigationSourceProjects.find(
                (value) => filters.project.kind === "project" && value.id === filters.project.id,
              )?.name ?? "项目已不可用")}
        </Tag>
      )}
      {search && (
        <Tag closable onClose={() => setNavigationSearch("")}>
          标题：{navigationSearch}
        </Tag>
      )}
      {scope !== "conversations" && filters.projectGroup.kind !== "all" && (
        <Tag closable onClose={() => updateFilters({ projectGroup: { kind: "all" } })}>
          项目分组：{filters.projectGroup.kind === "none" ? "无分组标签" : filters.projectGroup.name}
        </Tag>
      )}
      {scope !== "conversations" && (
        <p>
          项目列表：
          {filters.projectStatus === "active" ? "未归档" : filters.projectStatus === "archived" ? "仅归档" : "全部状态"}
        </p>
      )}
      <Button
        htmlType="button"
        type="tertiary"
        theme="borderless"
        size="small"
        disabled={!filtered}
        onClick={resetFilters}
      >
        重置筛选
      </Button>
    </div>
  );
}
