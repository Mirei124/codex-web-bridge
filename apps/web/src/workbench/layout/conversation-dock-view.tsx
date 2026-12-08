import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Actions, Layout, TabNode, TabSetNode, type Action, type Model } from "flexlayout-react";
import type { Conversation } from "@cwb/runtime-core";
import Button from "@douyinfe/semi-ui/lib/es/button";
import { dockGroups } from "./dock-model";
import type { ConversationDockModel, DockPanel, OpenDockPanel } from "./conversation-dock";
import { workspaceDockTranslation } from "../features/workspace/dock";
import "./conversation-dock.css";
interface Props {
  dock: ConversationDockModel;
  visible: boolean;
  dark: boolean;
  sourceLabel?: string;
  conversations: readonly Conversation[];
  navigationToken: unknown;
  requestedConversationId?: string;
  selectedConversationId?: string;
  onSelect(conversationId: string): void;
  onCloseConversation(conversationId: string): void;
  renderPanel(panel: DockPanel, active: boolean, controls: ReactNode, open: OpenDockPanel): ReactNode;
}
interface Presentation {
  visible: boolean;
  revision: number;
  render(panel: DockPanel, active: boolean): ReactNode;
}
const PresentationContext = createContext<Presentation | undefined>(undefined);
const kinds = ["files", "git", "history", "activity"] as const;
const labels = { conversation: "会话", files: "文件", git: "Git", history: "历史", activity: "活动与审批" };
/** Source-independent library presentation. Business clients and route ownership stay with callers. */
export function ConversationDockView(props: Props) {
  const { dock, visible, dark, conversations, navigationToken, requestedConversationId, selectedConversationId } =
    props;
  const [revision, setRevision] = useState(0);
  const internalNavigation = useRef<string | undefined>(undefined);
  const programmatic = useRef(false);
  const handled = useRef<unknown>(Symbol("unhandled"));
  const live = useRef(props);
  live.current = props;
  const open = (conversationId: string, kind: Parameters<OpenDockPanel>[0], filePath?: string) => {
    const conversation = live.current.conversations.find((value) => value.id === conversationId && !value.purpose);
    if (!conversation) return;
    programmatic.current = true;
    try {
      dock.open(conversationId, filePath ? "file" : kind, conversation.title, filePath);
    } finally {
      programmatic.current = false;
    }
    setRevision((value) => value + 1);
  };
  useEffect(() => {
    if (handled.current === navigationToken) return;
    if (!requestedConversationId) {
      handled.current = navigationToken;
      return;
    }
    if (!conversations.some((value) => value.id === requestedConversationId && !value.purpose)) return;
    handled.current = navigationToken;
    if (internalNavigation.current === requestedConversationId) {
      internalNavigation.current = undefined;
      return;
    }
    internalNavigation.current = undefined;
    open(requestedConversationId, "conversation");
  }, [navigationToken, requestedConversationId, conversations]);
  useEffect(() => {
    for (const panel of dock.panels.values()) {
      const conversation = conversations.find((value) => value.id === panel.conversationId);
      const node = dock.model.getNodeById(panel.id);
      if (!conversation || panel.kind === "file" || !(node instanceof TabNode)) continue;
      const name =
        panel.kind === "conversation"
          ? conversation.title || "会话"
          : `${labels[panel.kind]} · ${conversation.title || "会话"}`;
      if (node.getName() !== name) dock.model.doAction(Actions.updateNodeAttributes(panel.id, { name }));
    }
  }, [conversations, dock]);
  const changed = (_model: Model, action: Action) => {
    setRevision((value) => value + 1);
    if (
      programmatic.current ||
      ![Actions.SELECT_TAB, Actions.MOVE_NODE, Actions.SET_ACTIVE_TABSET, Actions.DELETE_TAB, Actions.ADD_TAB].includes(
        action.type,
      )
    )
      return;
    const selected = dock.model.getActiveTabset()?.getSelectedNode();
    const panel = selected && dock.panels.get(selected.getId());
    const current = live.current;
    if (action.type === Actions.DELETE_TAB) {
      const closed = dock.panels.get(action.data.node);
      if (closed?.kind === "file") dock.panels.delete(closed.id);
      if (closed?.kind === "conversation") current.onCloseConversation(closed.conversationId);
    }
    if (current.visible && panel && current.selectedConversationId !== panel.conversationId) {
      internalNavigation.current = panel.conversationId;
      current.onSelect(panel.conversationId);
    }
  };
  const controls = (conversationId: string) => (
    <div className="dock-workspace-controls" role="group" aria-label="打开此会话工作区">
      {kinds.map((kind) => (
        <Button
          key={kind}
          htmlType="button"
          theme="borderless"
          type="tertiary"
          onClick={() => open(conversationId, kind)}
        >
          {labels[kind]}
        </Button>
      ))}
    </div>
  );
  return (
    <section
      hidden={!visible}
      className={`conversation-dock workspace-dock ${dockGroups(dock.model).length > 1 ? "is-split" : ""} flexlayout__theme_${dark ? "dark" : "light"}`}
      aria-label={props.sourceLabel ? `会话与工作区标签 · ${props.sourceLabel}` : "会话与工作区标签"}
      data-layout-revision={revision}
    >
      <div className="conversation-dock-toolbar">
        <span>拖动标签可左右分栏；关闭标签不会停止任务。</span>
        {selectedConversationId && (
          <Button
            htmlType="button"
            theme="borderless"
            type="tertiary"
            onClick={() => open(selectedConversationId, "conversation")}
          >
            重新打开当前会话
          </Button>
        )}
      </div>
      {dockGroups(dock.model).every((group) => group.getChildren().length === 0) && (
        <p role="status">没有打开的标签。可从导航或上方按钮重新打开；任务继续运行。</p>
      )}
      <PresentationContext.Provider
        value={{
          visible,
          revision,
          render: (panel, active) =>
            props.renderPanel(panel, active, controls(panel.conversationId), (kind, filePath) =>
              open(panel.conversationId, kind, filePath),
            ),
        }}
      >
        <div className="workspace-dock-grid">
          <Layout
            model={dock.model}
            supportsPopout={false}
            i18nTranslator={workspaceDockTranslation}
            onAction={(action) => (dock.allow(action) ? action : undefined)}
            onModelChange={changed}
            factory={(node) => {
              const panel = dock.panels.get(node.getId());
              return panel ? <DockPane node={node} panel={panel} /> : <p>标签目标不可用。</p>;
            }}
          />
        </div>
      </PresentationContext.Provider>
    </section>
  );
}
function DockPane({ node, panel }: { node: TabNode; panel: DockPanel }) {
  const presentation = useContext(PresentationContext)!;
  const parent = node.getParent();
  return presentation.render(
    panel,
    presentation.visible && parent instanceof TabSetNode && parent.getSelectedNode() === node,
  );
}
