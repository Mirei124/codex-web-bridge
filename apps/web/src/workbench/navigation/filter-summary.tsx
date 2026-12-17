import { Button } from "../components/ui/button";
import { X } from "lucide-react";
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
  if (!filtered) return null;
  return (
    <div className="navigation-filter-summary" role="group" aria-label="当前列表筛选">
      <p>
        {scope === "projects" ? "项目列表" : conversationFiltered ? "会话已筛选" : "全部会话"} · {scopeLabel}
      </p>
      {scope !== "projects" && filters.agentId !== null && (
        <Button type="button" size="sm" variant="secondary" onClick={() => updateFilters({ agentId: null })}>
          会话 Agent：{agents.find((value) => value.id === filters.agentId)?.name ?? filters.agentId}
          <X aria-hidden />
          <span className="sr-only">移除筛选</span>
        </Button>
      )}
      {scope !== "projects" && filters.project.kind !== "all" && (
        <Button type="button" size="sm" variant="secondary" onClick={() => updateFilters({ project: { kind: "all" } })}>
          会话项目：
          {filters.project.kind === "none"
            ? "无项目"
            : (navigationSourceProjects.find(
                (value) => filters.project.kind === "project" && value.id === filters.project.id,
              )?.name ?? "项目已不可用")}
          <X aria-hidden />
          <span className="sr-only">移除筛选</span>
        </Button>
      )}
      {search && (
        <Button type="button" size="sm" variant="secondary" onClick={() => setNavigationSearch("")}>
          标题：{navigationSearch}
          <X aria-hidden />
          <span className="sr-only">移除筛选</span>
        </Button>
      )}
      {scope !== "conversations" && filters.projectGroup.kind !== "all" && (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => updateFilters({ projectGroup: { kind: "all" } })}
        >
          项目分组：{filters.projectGroup.kind === "none" ? "无分组标签" : filters.projectGroup.name}
          <X aria-hidden />
          <span className="sr-only">移除筛选</span>
        </Button>
      )}
      {scope !== "conversations" && (
        <p>
          项目列表：
          {filters.projectStatus === "active" ? "未归档" : filters.projectStatus === "archived" ? "仅归档" : "全部状态"}
        </p>
      )}
      <Button
        type="button"

        variant="ghost"
        size="sm"
        disabled={!filtered}
        onClick={resetFilters}
      >
        重置筛选
      </Button>
    </div>
  );
}
