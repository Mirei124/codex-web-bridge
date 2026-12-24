import { useLayoutEffect, useRef } from "react";
import { FieldDescription } from "../components/ui/field-description";
import { X, Users, Folder, Tags } from "lucide-react";
import type { Agent, Project } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { type NavigationFilters, projectFilterKey, projectGroupKey } from "./filters";

export function NavigationFilterSummary({
  filters,
  triggerId,
  updateFilters,
  resetFilters,
  agents,
  projects,
  scopeLabel,
  scope = "all",
  compact = false,
}: {
  filters: NavigationFilters;
  triggerId: string;
  updateFilters(patch: Partial<NavigationFilters>): void;
  resetFilters(): void;
  agents: readonly Agent[];
  projects: readonly Project[];
  scopeLabel: string;
  compact?: boolean;
  scope?: "all" | "conversations" | "projects";
}) {
  const removal = useRef<{ removed: HTMLButtonElement; neighbor?: HTMLButtonElement }>(undefined);
  useLayoutEffect(() => {
    const pending = removal.current;
    if (!pending) return;
    removal.current = undefined;
    const { removed, neighbor } = pending;
    const owner = removed.ownerDocument;
    if (removed.isConnected || (owner.activeElement && owner.activeElement !== owner.body)) return;
    if (neighbor?.isConnected) neighbor.focus();
    else owner.getElementById(triggerId)?.focus();
  });
  const items: { key: string; label: string; short: string; icon?: React.ReactNode; remove(): void }[] = [];
  const search = filters.search.trim();
  if (search)
    items.push({ key: "search", label: `标题：${search}`, short: search, remove: () => updateFilters({ search: "" }) });
  if (scope !== "projects") {
    for (const id of filters.agentIds) {
      const name = agents.find((agent) => agent.id === id)?.name ?? id;
      items.push({
        key: `agent:${id}`,
        label: `会话 Agent：${name}`,
        short: name,
        icon: <Users aria-hidden />,
        remove: () => updateFilters({ agentIds: filters.agentIds.filter((item) => item !== id) }),
      });
    }
    for (const id of filters.projectIds) {
      const name =
        id === projectFilterKey(undefined)
          ? "无项目"
          : (projects.find((project) => projectFilterKey(project.id) === id)?.name ?? "项目已不可用");
      items.push({
        key: `project:${id}`,
        label: `会话项目：${name}`,
        short: name,
        icon: <Folder aria-hidden />,
        remove: () => updateFilters({ projectIds: filters.projectIds.filter((item) => item !== id) }),
      });
    }
  }
  if (scope !== "conversations") {
    for (const id of filters.projectGroups) {
      const name = projects.find((project) => projectGroupKey(project.group) === id)?.group ?? "无分组标签";
      items.push({
        key: `group:${id}`,
        label: `项目分组：${name}`,
        short: name,
        icon: <Tags aria-hidden />,
        remove: () => updateFilters({ projectGroups: filters.projectGroups.filter((item) => item !== id) }),
      });
    }
  }
  const status = scope !== "conversations" && filters.projectStatuses.join(",") !== "active";
  const statusName = filters.projectStatuses.join(",") === "archived" ? "仅归档" : "全部状态";
  if (status && compact)
    items.push({
      key: "status",
      label: `项目状态：${statusName}`,
      short: statusName,
      remove: () => updateFilters({ projectStatuses: ["active"] }),
    });
  if (!items.length && !status) return null;
  return (
    <div
      className="flex min-h-0 min-w-0 max-h-[30vh] flex-wrap items-center gap-1.5 overflow-auto"
      role="group"
      aria-label="当前列表筛选"
    >
      {!compact && <FieldDescription className="basis-full">{scopeLabel}</FieldDescription>}
      <Button type="button" variant="ghost" size="sm" onClick={resetFilters}>
        重置筛选
      </Button>
      {items.map((item) => (
        <Button
          key={item.key}
          type="button"
          size="sm"
          variant={compact ? "outline" : "secondary"}
          className="min-w-0 max-w-full"
          title={item.label}
          aria-label={`${item.label} 移除筛选`}
          data-filter-chip
          onClick={(event) => {
            const removed = event.currentTarget;
            if (removed.ownerDocument.activeElement === removed) {
              const neighbor = removed.nextElementSibling?.matches("[data-filter-chip]")
                ? removed.nextElementSibling
                : removed.previousElementSibling?.matches("[data-filter-chip]")
                  ? removed.previousElementSibling
                  : undefined;
              removal.current = { removed, neighbor: neighbor as HTMLButtonElement | undefined };
            }
            item.remove();
          }}
        >
          {compact && item.icon}
          <span className="min-w-0 truncate">{compact ? item.short : item.label}</span>
          <X aria-hidden />
        </Button>
      ))}
      {status && !compact && <FieldDescription className="basis-full">项目状态：{statusName}</FieldDescription>}
    </div>
  );
}
