import { X } from "lucide-react";
import type { Agent, Project } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { type NavigationFilters, projectFilterKey, projectGroupKey } from "./filters";
import "./filters.css";

export function NavigationFilterSummary({
  filters,
  updateFilters,
  resetFilters,
  agents,
  projects,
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
  const search = filters.search.trim();
  const conversations = scope !== "projects" && !!(filters.agentIds.length || filters.projectIds.length);
  const projectGroups = scope !== "conversations" && filters.projectGroups.length > 0;
  const projectStatus = scope !== "conversations" && filters.projectStatuses.join(",") !== "active";
  if (!search && !conversations && !projectGroups && !projectStatus) return null;
  return (
    <div className="navigation-filter-summary" role="group" aria-label="当前列表筛选">
      <p>{scopeLabel}</p>
      {search && (
        <Button type="button" size="sm" variant="secondary" onClick={() => updateFilters({ search: "" })}>
          标题：{search}
          <X aria-hidden />
          <span className="sr-only">移除筛选</span>
        </Button>
      )}
      {conversations && (
        <>
          {filters.agentIds.map((id) => (
            <Button
              key={id}
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => updateFilters({ agentIds: filters.agentIds.filter((item) => item !== id) })}
            >
              会话 Agent：{agents.find((agent) => agent.id === id)?.name ?? id}
              <X aria-hidden />
              <span className="sr-only">移除筛选</span>
            </Button>
          ))}
          {filters.projectIds.map((id) => (
            <Button
              key={id}
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => updateFilters({ projectIds: filters.projectIds.filter((item) => item !== id) })}
            >
              会话项目：
              {id === projectFilterKey(undefined)
                ? "无项目"
                : (projects.find((project) => projectFilterKey(project.id) === id)?.name ?? "项目已不可用")}
              <X aria-hidden />
              <span className="sr-only">移除筛选</span>
            </Button>
          ))}
        </>
      )}
      {projectGroups &&
        filters.projectGroups.map((id) => (
          <Button
            key={id}
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => updateFilters({ projectGroups: filters.projectGroups.filter((item) => item !== id) })}
          >
            项目分组：{projects.find((project) => projectGroupKey(project.group) === id)?.group ?? "无分组标签"}
            <X aria-hidden />
            <span className="sr-only">移除筛选</span>
          </Button>
        ))}
      {projectStatus && <p>项目状态：{filters.projectStatuses.join(",") === "archived" ? "仅归档" : "全部状态"}</p>}
      <Button type="button" variant="ghost" size="sm" onClick={resetFilters}>
        重置筛选
      </Button>
    </div>
  );
}
