import { FormError } from "../../components/ui/status";
import styles from "../../layout/flexlayout.module.css";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Actions, I18nLabelDefaults, Layout } from "flexlayout-react";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { Plus, X } from "lucide-react";
import { IconButton } from "../../components/ui/icon-button";
import { PanelHeader } from "../../components/ui/panel";
import type { DesktopBridge, WorkspaceTarget } from "@cwb/desktop-contracts";
import { randomId } from "../../random-id";
import {
  createWorkspaceDockModel,
  allowWorkspaceDockAction,
  snapshotWorkspaceDock,
  dockGroups,
} from "../../layout/dock-model";
import {
  workspacePanelKinds,
  workspaceTargetKey,
  type WorkspacePanelIdentity,
  type WorkspacePanelKind,
} from "../../layout/panel-identity";
import { sessionDockLayouts } from "../../layout/session-layouts";
import type { SafeDockLayout } from "../../layout/safe-layout";
import { WorkspaceClient, type WorkspaceReader } from "./client";
import { WorkspaceContent } from "./content";
import "flexlayout-react/style/combined.css";
export function workspaceDockTranslation(key: string): string {
  const translations: Record<string, string> = {
    "flexlayout.ui.close.tab": "关闭标签",
    "flexlayout.ui.overflow.menu.tooltip": "更多标签",
    "flexlayout.ui.splitter": "调整分栏",
  };
  return translations[key] ?? I18nLabelDefaults[key] ?? key;
}
const labels = { files: "文件", git: "Git", history: "历史", activity: "活动" };
export interface WorkspaceDockProps {
  bridge: DesktopBridge;
  reader?: WorkspaceReader;
  fixedGitScope?: "conversation";
  requestedTab?: WorkspacePanelKind;
  onTabSelected?(kind: WorkspacePanelKind): void;
  target: WorkspaceTarget;
  generation: string;
  cwd: string;
  sequence: number;
  ready: boolean;
  dark: boolean;
  activity: ReactNode;
  idle?: boolean;
  pendingCount: number;
  id: string;
  controlId: string;
  onClose(): void;
}
function stableTarget(target: WorkspaceTarget) {
  return { deviceId: target.remote?.hostId ?? "primary", conversationId: target.conversationId };
}
/** The session key fences all pane state when the actual bridge or Server generation changes. */
export function WorkspaceDock(props: WorkspaceDockProps) {
  const session = sessionDockLayouts(props.bridge),
    scope = workspaceTargetKey(stableTarget(props.target));
  return <DockSession key={JSON.stringify([session.key, props.generation, scope])} {...props} />;
}
function DockSession(props: WorkspaceDockProps) {
  const { bridge, target, generation, cwd, ready, dark, id, controlId, onClose, pendingCount } = props;
  const session = sessionDockLayouts(bridge),
    identity = stableTarget(target),
    scope = workspaceTargetKey(identity);
  const [dock, setDock] = useState(() => {
    const cached = session.read(generation, scope);
    const initial: SafeDockLayout = cached ?? {
      version: 1,
      groups: [
        {
          id: "left",
          weight: 100,
          selected: props.requestedTab ?? "activity",
          panels: workspacePanelKinds.map((kind) => ({ id: kind, kind, target: identity })),
        },
      ],
    };
    return createWorkspaceDockModel(initial);
  });
  const [revision, setRevision] = useState(0),
    [error, setError] = useState<string>(),
    [filter, setFilter] = useState("");
  useEffect(() => setFilter(""), [cwd]);
  const changed = () => {
    try {
      session.save(generation, scope, snapshotWorkspaceDock(dock.model, dock.panels));
      setError(undefined);
    } catch {
      setError("无法保存当前标签布局，请重新打开需要的标签。");
    }
    setRevision((value) => value + 1);
  };
  const open = (kind: WorkspacePanelKind) => {
    const layout = snapshotWorkspaceDock(dock.model, dock.panels);
    const existing = layout.groups
      .flatMap((group) => group.panels)
      .find((panel) => panel.kind === kind && workspaceTargetKey(panel.target) === scope);
    if (existing) {
      dock.model.doAction(Actions.selectTab(existing.id));
      changed();
      return;
    }
    const activeIndex = dockGroups(dock.model).findIndex((group) => group === dock.model.getActiveTabset());
    const group = layout.groups[Math.max(0, activeIndex)]!;
    const panel = { id: randomId(), kind, target: identity };
    group.panels.push(panel);
    group.selected = panel.id;
    const next = createWorkspaceDockModel(layout, dock.model);
    session.save(generation, scope, layout);
    setDock(next);
    setRevision((value) => value + 1);
  };
  useEffect(() => {
    if (props.requestedTab) open(props.requestedTab);
  }, [props.requestedTab]);
  function modelChanged() {
    changed();
    const node = dock.model.getActiveTabset()?.getSelectedNode();
    const selected = node && dock.panels.get(node.getId());
    if (selected) props.onTabSelected?.(selected.kind);
  }
  const empty = !snapshotWorkspaceDock(dock.model, dock.panels).groups.some((group) => group.panels.length);
  return (
    <aside
      className={`workspace-dock flex min-h-0 min-w-0 w-3/5 shrink-0 flex-col overflow-hidden max-xl:w-1/2 max-md:w-full ${styles.adapter} flexlayout__theme_${dark ? "dark" : "light"}`}
      id={id}
      aria-label="会话工作区"
      data-layout-revision={revision}
    >
      <PanelHeader
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton label="打开工作区标签" icon={<Plus />} />
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {workspacePanelKinds.map((kind) => (
                  <DropdownMenuItem key={kind} onSelect={() => open(kind)}>
                    {labels[kind]}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            <IconButton
              icon={<X />}
              label="关闭工作区"
              onClick={(event) => {
                event.currentTarget.ownerDocument.getElementById(controlId)?.focus();
                onClose();
              }}
            />
          </>
        }
      >
        <h2>工作区{pendingCount > 0 ? ` · 待处理 ${pendingCount}` : ""}</h2>
      </PanelHeader>
      {error && <FormError>{error}</FormError>}
      <div className={`workspace-dock-grid relative min-h-0 min-w-0 flex-1 ${styles.grid}`}>
        {empty ? (
          <div className="grid gap-2 p-3">
            <p>没有打开的工作区标签</p>
            <p>从上方菜单重新打开。关闭标签后任务继续运行。</p>
          </div>
        ) : (
          <Layout
            model={dock.model}
            supportsPopout={false}
            onAction={(action) => (allowWorkspaceDockAction(dock.model, action) ? action : undefined)}
            onModelChange={modelChanged}
            i18nTranslator={workspaceDockTranslation}
            factory={(node) => {
              const panel = dock.panels.get(node.getId());
              if (!panel) return <p role="status">标签身份已失效。</p>;
              if (workspaceTargetKey(panel.target) !== scope)
                return <p role="status">此标签不属于当前工作区，请重新打开。</p>;
              return (
                <WorkspaceDockPane
                  key={panel.id}
                  {...props}
                  panel={panel}
                  onSelectTab={open}
                  filterDraft={{ value: filter, set: setFilter }}
                />
              );
            }}
          />
        )}
      </div>
    </aside>
  );
}
function WorkspaceDockPane({
  panel,
  onSelectTab,
  filterDraft,
  ...props
}: WorkspaceDockProps & {
  panel: WorkspacePanelIdentity;
  onSelectTab(tab: WorkspacePanelKind): void;
  filterDraft: { value: string; set(value: string): void };
}) {
  const { bridge, reader, target, generation, cwd, ready, sequence, activity, idle } = props;
  const client = useMemo(
    () => new WorkspaceClient(reader ?? bridge, target),
    [bridge, reader, target.conversationId, target.remote?.hostId, target.remote?.instanceId, generation],
  );
  useEffect(() => {
    if (!ready) {
      client.stop();
      return;
    }
    if (props.fixedGitScope) client.selectGitScope(props.fixedGitScope);
    client.selectTab(panel.kind);
    return client.start(sequence);
  }, [client, panel.kind, ready, cwd, generation]);
  return (
    <div
      className="workspace-dock-content h-full w-full min-h-0 min-w-0 overflow-auto p-3"
      data-workspace-kind={panel.kind}
    >
      {!ready ? <p role="status">正在等待读取工作区目标，连接恢复后可继续查看。</p> : null}
      <WorkspaceContent
        client={client}
        fixedGitScope={props.fixedGitScope}
        tab={panel.kind}
        cwd={cwd}
        ready={ready}
        activity={activity}
        idle={idle}
        onSelectTab={onSelectTab}
        filterDraft={filterDraft}
      />
    </div>
  );
}
