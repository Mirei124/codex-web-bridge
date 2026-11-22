import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Actions, Layout, TabNode, TabSetNode, type Model, type Action } from "flexlayout-react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import Button from "@douyinfe/semi-ui/lib/es/button";
import type { WorkbenchShell } from "./use-workbench-shell";
import { dockGroups } from "./layout/dock-model";
import { primaryDock, type PrimaryPanel, type PrimaryPanelKind } from "./layout/primary-dock";
import { PrimaryConversationPane } from "./conversation-route";
import { PrimaryWorkspacePane } from "./features/workspace/primary-dock-pane";
import { workspaceDockTranslation } from "./features/workspace/dock";
import "./primary-dock.css";
const Presentation = createContext({ visible: false, revision: 0 });
export function PrimaryDock({ shell, bridge }: { shell: WorkbenchShell; bridge: DesktopBridge }) {
  const instanceId = shell.desktop.instanceId;
  return instanceId ? (
    <PrimaryDockSession key={instanceId} shell={shell} bridge={bridge} instanceId={instanceId} />
  ) : null;
}
function PrimaryDockSession({
  shell,
  bridge,
  instanceId,
}: {
  shell: WorkbenchShell;
  bridge: DesktopBridge;
  instanceId: string;
}) {
  const [dock] = useState(() => primaryDock(bridge, instanceId));
  const [revision, setRevision] = useState(0);
  const internalNavigation = useRef<string | undefined>(undefined);
  const visible = shell.mode === "conversation";
  const programmatic = useRef(false);
  const handledRoute = useRef<typeof shell.route | undefined>(undefined);
  const live = useRef(shell);
  live.current = shell;
  const open = (conversationId: string, kind: PrimaryPanelKind) => {
    const conversation = shell.snapshot?.conversations.find((value) => value.id === conversationId && !value.purpose);
    if (!conversation) return;
    programmatic.current = true;
    try {
      dock.open(conversationId, kind, conversation.title);
    } finally {
      programmatic.current = false;
    }
    setRevision((value) => value + 1);
  };
  // Route object changes only for explicit navigation, including reopening the same route.
  // Model changes and closing a tab do not recreate that navigation intent.
  useEffect(() => {
    if (handledRoute.current === shell.route) return;
    if (shell.route.kind !== "conversation") {
      handledRoute.current = shell.route;
      return;
    }
    const conversationId = shell.route.conversationId;
    if (!shell.snapshot?.conversations.some((value) => value.id === conversationId && !value.purpose)) return;
    handledRoute.current = shell.route;
    if (internalNavigation.current === shell.route.conversationId) {
      internalNavigation.current = undefined;
      return;
    }
    internalNavigation.current = undefined;
    open(shell.route.conversationId, "conversation");
  }, [shell.route, instanceId, shell.snapshot?.conversations]);
  useEffect(() => {
    if (shell.desktop.instanceId !== instanceId) return;
    for (const panel of dock.panels.values()) {
      const conversation = shell.snapshot?.conversations.find((value) => value.id === panel.conversationId);
      const node = dock.model.getNodeById(panel.id);
      if (!conversation || !(node instanceof TabNode)) continue;
      const labels = { conversation: "会话", files: "文件", git: "Git", history: "历史", activity: "活动" };
      const name =
        panel.kind === "conversation"
          ? conversation.title || "会话"
          : `${labels[panel.kind]} · ${conversation.title || "会话"}`;
      if (node.getName() !== name) dock.model.doAction(Actions.updateNodeAttributes(panel.id, { name }));
    }
  }, [shell.snapshot?.conversations, dock, instanceId]);
  const changed = (_model: Model, action: Action) => {
    setRevision((value) => value + 1);
    if (
      ![Actions.SELECT_TAB, Actions.MOVE_NODE, Actions.SET_ACTIVE_TABSET, Actions.DELETE_TAB, Actions.ADD_TAB].includes(
        action.type,
      )
    )
      return;
    if (programmatic.current) return;
    const current = live.current;
    const selected = dock.model.getActiveTabset()?.getSelectedNode();
    const panel = selected && dock.panels.get(selected.getId());
    if (
      current.mode === "conversation" &&
      panel &&
      (current.route.kind !== "conversation" || current.route.conversationId !== panel.conversationId)
    ) {
      internalNavigation.current = panel.conversationId;
      current.navigate({ kind: "conversation", conversationId: panel.conversationId });
    }
  };
  const workspaceControls = (conversationId: string) => (
    <div className="primary-workspace-controls" role="group" aria-label="打开此会话工作区">
      {(["files", "git", "history", "activity"] as const).map((kind, index) => (
        <Button
          key={kind}
          htmlType="button"
          theme="borderless"
          type="tertiary"
          onClick={() => open(conversationId, kind)}
        >
          {["文件", "Git", "历史", "活动与审批"][index]}
        </Button>
      ))}
    </div>
  );
  return (
    <section
      hidden={!visible}
      className={`primary-dock workspace-dock ${dockGroups(dock.model).length > 1 ? "is-split" : ""} flexlayout__theme_${shell.dark ? "dark" : "light"}`}
      aria-label="会话与工作区标签"
      data-layout-revision={revision}
    >
      <div className="primary-dock-toolbar">
        <span>拖动标签可左右分栏；关闭标签不会停止任务。</span>
        {shell.conversation && (
          <Button
            htmlType="button"
            theme="borderless"
            type="tertiary"
            onClick={() => open(shell.conversation!.id, "conversation")}
          >
            重新打开当前会话
          </Button>
        )}
      </div>
      {dockGroups(dock.model).every((group) => group.getChildren().length === 0) && (
        <p role="status">没有打开的标签。可从导航或上方按钮重新打开；任务继续运行。</p>
      )}
      <Presentation.Provider value={{ visible, revision }}>
        <div className="workspace-dock-grid">
          <Layout
            model={dock.model}
            supportsPopout={false}
            i18nTranslator={workspaceDockTranslation}
            onAction={(action) => (dock.allow(action) ? action : undefined)}
            onModelChange={changed}
            factory={(node) => {
              const panel = dock.panels.get(node.getId());
              if (!panel) return <p>标签目标不可用。</p>;
              return (
                <PrimaryDockPane
                  node={node}
                  panel={panel}
                  shell={shell}
                  bridge={bridge}
                  instanceId={instanceId}
                  open={open}
                  workspaceControls={workspaceControls}
                />
              );
            }}
          />
        </div>
      </Presentation.Provider>
    </section>
  );
}

function PrimaryDockPane({
  node,
  panel,
  shell,
  bridge,
  instanceId,
  open,
  workspaceControls,
}: {
  node: TabNode;
  panel: PrimaryPanel;
  shell: WorkbenchShell;
  bridge: DesktopBridge;
  instanceId: string;
  open(conversationId: string, kind: PrimaryPanelKind): void;
  workspaceControls(conversationId: string): import("react").ReactNode;
}) {
  const presentation = useContext(Presentation);
  const active =
    presentation.visible &&
    node.getParent() instanceof TabSetNode &&
    (node.getParent() as TabSetNode).getSelectedNode() === node;
  return panel.kind === "conversation" ? (
    <PrimaryConversationPane
      shell={shell}
      bridge={bridge}
      instanceId={instanceId}
      conversationId={panel.conversationId}
      active={active}
      workspaceControl={workspaceControls(panel.conversationId)}
    />
  ) : (
    <PrimaryWorkspacePane
      shell={shell}
      bridge={bridge}
      instanceId={instanceId}
      panel={panel}
      open={(kind) => open(panel.conversationId, kind)}
    />
  );
}
