import type { Agent, Project } from "@cwb/runtime-core";
import { MultiFilterBar, type FilterDimension } from "../components/multi-filter-bar";
import { groupNavigationProjects, projectFilterKey, projectGroupKey, type NavigationFilters } from "./filters";

export function NavigationFilterBar({
  active = true,
  triggerId,
  compact,
  scope = "all",
  filters,
  updateFilters,
  resetFilters,
  agents,
  projects,
  preparePresentation,
  children,
  renderHeader,
  collapsedContent,
  projectDevice,
  customDimensions,
  customFiltered,
}: {
  active?: boolean;
  triggerId?: string;
  compact?: boolean;
  scope?: "all" | "conversations" | "projects";
  filters: NavigationFilters;
  updateFilters(patch: Partial<NavigationFilters>): void;
  resetFilters(): void;
  agents: readonly Agent[];
  projects: readonly Project[];
  preparePresentation(): Promise<() => void>;
  children?: React.ReactNode;
  renderHeader?: (trigger: React.ReactNode) => React.ReactNode;
  collapsedContent?: React.ReactNode;
  projectDevice?: FilterDimension;
  customDimensions?: readonly FilterDimension[];
  customFiltered?: boolean;
}) {
  if (!active) return renderHeader ? renderHeader(null) : (children ?? null);
  const dimensions: FilterDimension[] = [];
  if (scope !== "projects") {
    dimensions.push(
      {
        label: "会话 Agent",
        shortLabel: "Agent",
        selected: filters.agentIds,
        options: agents.map(({ id, name }) => ({ value: id, label: name ?? id })),
        onChange: (agentIds) => updateFilters({ agentIds }),
      },
      {
        label: "会话所属项目",
        shortLabel: "项目",
        selected: filters.projectIds,
        options: [
          { value: projectFilterKey(undefined), label: "无项目" },
          ...projects.map(({ id, name }) => ({ value: projectFilterKey(id), label: name })),
        ],
        onChange: (projectIds) => updateFilters({ projectIds }),
      },
    );
  }
  if (scope !== "conversations") {
    if (projectDevice) dimensions.push(projectDevice);
    dimensions.push(
      {
        label: "项目分组",
        shortLabel: "项目分组",
        selected: filters.projectGroups,
        options: groupNavigationProjects(projects).map(({ name }) => ({
          value: projectGroupKey(name),
          label: name ?? "无分组标签",
        })),
        onChange: (projectGroups) => updateFilters({ projectGroups }),
      },
      {
        label: "项目状态",
        shortLabel:
          filters.projectStatuses.length === 1
            ? filters.projectStatuses[0] === "active"
              ? "未归档"
              : "已归档"
            : "全部状态",
        hideCount: true,
        selected: filters.projectStatuses,
        options: [
          { value: "active", label: "未归档项目" },
          { value: "archived", label: "已归档项目" },
        ],
        onChange: (projectStatuses) => updateFilters({ projectStatuses }),
      },
    );
  }
  return (
    <MultiFilterBar
      dimensions={customDimensions ?? dimensions}
      clear={
        compact &&
        !customFiltered &&
        !filters.search.trim() &&
        !(scope !== "projects" && (filters.agentIds.length || filters.projectIds.length)) &&
        !(scope !== "conversations" && (filters.projectGroups.length || filters.projectStatuses.join(",") !== "active"))
          ? undefined
          : resetFilters
      }
      compact={compact}
      triggerId={triggerId}
      renderHeader={renderHeader}
      collapsedContent={collapsedContent}
      preparePresentation={preparePresentation}
    >
      {children}
    </MultiFilterBar>
  );
}
