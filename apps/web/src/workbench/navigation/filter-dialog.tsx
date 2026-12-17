import { useEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "../components/ui/dialog";
import { Filter } from "lucide-react";
import type { Agent, Project } from "@cwb/runtime-core";
import { errorMessage } from "../client";
import { projectGroupKey, type NavigationFilters, type ProjectFilter, type ProjectGroupFilter } from "./filters";
import "./filters.css";
const all = JSON.stringify(["all"]),
  none = JSON.stringify(["none"]);
export interface NavigationFilterDialogProps {
  /** Hidden resident workspaces must not retain body portals or a native cover. */
  active?: boolean;
  compact?: boolean;
  scope?: "all" | "conversations" | "projects";
  filters: NavigationFilters;
  updateFilters(patch: Partial<NavigationFilters>): void;
  resetFilters(): void;
  agents: readonly Agent[];
  projects: readonly Project[];
  id: string;
  preparePresentation(): Promise<() => void>;
}
/** The existing BrowserClient remains the sole native presentation owner. */
export function NavigationFilterDialog(props: NavigationFilterDialogProps) {
  return props.active === false ? null : <ActiveNavigationFilterDialog {...props} />;
}

function ActiveNavigationFilterDialog(props: NavigationFilterDialogProps) {
  const { filters, updateFilters, resetFilters, agents, projects, id, preparePresentation } = props;
  const [prepared, setPrepared] = useState(false),
    [visible, setVisible] = useState(false),
    [pending, setPending] = useState(false),
    [closing, setClosing] = useState(false),
    [error, setError] = useState<string>();
  const alive = useRef(true),
    sequence = useRef(0),
    release = useRef<(() => void) | undefined>(undefined);
  const releasePresentation = () => {
    const current = release.current;
    release.current = undefined;
    current?.();
  };
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      sequence.current++;
      releasePresentation();
    };
  }, []);
  const open = async () => {
    if (pending || visible || closing) return;
    const ticket = ++sequence.current;
    setPending(true);
    setError(undefined);
    try {
      const covered = await preparePresentation();
      if (!alive.current || ticket !== sequence.current) {
        covered();
        return;
      }
      release.current = covered;
      setPrepared(true);
      setVisible(true);
    } catch (failure) {
      if (alive.current && ticket === sequence.current)
        setError(errorMessage(failure, "无法确认网页隐藏，请重试筛选。"));
    } finally {
      if (alive.current && ticket === sequence.current) setPending(false);
    }
  };
  const close = () => {
    sequence.current++;
    setClosing(true);
    setVisible(false);
  };
  const agentOptions = [
    { value: all, label: "全部 Agent" },
    ...agents.map((agent) => ({ value: JSON.stringify(["agent", agent.id]), label: agent.name ?? agent.id })),
  ];
  const projectOptions: Array<{ value: string; label: string; filter: ProjectFilter }> = [
    { value: all, label: "全部项目与无项目", filter: { kind: "all" } },
    { value: none, label: "无项目", filter: { kind: "none" } },
    ...projects.map((project) => ({
      value: JSON.stringify(["project", project.id]),
      label: project.name + (project.archived ? "（已归档）" : ""),
      filter: { kind: "project" as const, id: project.id },
    })),
  ];
  const groupOptions: Array<{ value: string; label: string; filter: ProjectGroupFilter }> = [
    { value: all, label: "全部分组", filter: { kind: "all" } },
    { value: none, label: "无分组标签", filter: { kind: "none" } },
    ...[...new Set(projects.flatMap((project) => (project.group === undefined ? [] : [project.group])))].map(
      (name) => ({ value: projectGroupKey(name), label: `分组：${name}`, filter: { kind: "group" as const, name } }),
    ),
  ];
  const projectValue =
    filters.project.kind === "all"
      ? all
      : filters.project.kind === "none"
        ? none
        : JSON.stringify(["project", filters.project.id]);
  const groupValue =
    filters.projectGroup.kind === "all"
      ? all
      : filters.projectGroup.kind === "none"
        ? none
        : projectGroupKey(filters.projectGroup.name);
  return (
    <>
      <Button
        id={`${id}-open-filters`}
        type="button"
        variant="outline"
        size="sm"
        aria-busy={pending}
        disabled={pending || closing}
        onClick={() => void open()}
        aria-label="筛选列表"
      >
        <Filter aria-hidden />
        {!props.compact && "筛选列表"}
      </Button>
      {error && <p role="alert">{error}</p>}
      {prepared && (
        <Dialog
          open={visible}
          onOpenChange={(open) => {
            if (!open) close();
          }}
        >
          <DialogContent
            className="max-w-[560px]"
            aria-describedby={undefined}
            onInteractOutside={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              releasePresentation();
              if (alive.current) {
                setPrepared(false);
                setClosing(false);
                const ticket = sequence.current;
                requestAnimationFrame(() => {
                  if (!alive.current || ticket !== sequence.current) return;
                  if (document.activeElement === document.body || document.activeElement === document.documentElement)
                    document.getElementById(`${id}-open-filters`)?.focus();
                });
              }
            }}
          >
            <DialogTitle>筛选当前设备的列表</DialogTitle>
            <div className="navigation-filter-fields">
              {props.scope !== "projects" && (
                <>
                  <h3>会话筛选</h3>
                  <p>仅整理列表，不切换当前会话或停止任务。</p>
                  <label id={`${id}-agent-label`}>会话 Agent</label>
                  <select
                    id={`${id}-agent`}
                    aria-labelledby={`${id}-agent-label`}
                    value={filters.agentId === null ? all : JSON.stringify(["agent", filters.agentId])}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (typeof value !== "string") return;
                      const agent = agents.find((item) => JSON.stringify(["agent", item.id]) === value);
                      if (value === all || agent) updateFilters({ agentId: agent?.id ?? null });
                    }}
                  >
                    {agentOptions.map(({ value, label }) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <label id={`${id}-project-label`}>会话所属项目</label>
                  <select
                    id={`${id}-project`}
                    aria-labelledby={`${id}-project-label`}
                    value={projectValue}
                    onChange={(event) => {
                      const value = event.target.value;
                      const option = projectOptions.find((item) => item.value === value);
                      if (option) updateFilters({ project: option.filter });
                    }}
                  >
                    {projectOptions.map(({ value, label }) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </>
              )}
              {props.scope !== "conversations" && (
                <>
                  <h3>项目列表筛选</h3>
                  <p>归档只整理项目列表，不删除会话。</p>
                  <label id={`${id}-group-label`}>项目分组</label>
                  <select
                    id={`${id}-group`}
                    aria-labelledby={`${id}-group-label`}
                    value={groupValue}
                    onChange={(event) => {
                      const value = event.target.value;
                      const option = groupOptions.find((item) => item.value === value);
                      if (option) updateFilters({ projectGroup: option.filter });
                    }}
                  >
                    {groupOptions.map(({ value, label }) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <label id={`${id}-status-label`}>项目状态</label>
                  <select
                    id={`${id}-status`}
                    aria-labelledby={`${id}-status-label`}
                    value={filters.projectStatus}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (value === "active" || value === "archived" || value === "all")
                        updateFilters({ projectStatus: value });
                    }}
                  >
                    {[
                      { value: "active", label: "未归档项目" },
                      { value: "archived", label: "已归档项目" },
                      { value: "all", label: "全部项目" },
                    ].map(({ value, label }) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={resetFilters}>
                重置筛选
              </Button>
              <Button type="button" variant="outline" onClick={close}>
                完成
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
