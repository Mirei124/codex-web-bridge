import { PopoutDesignProvider } from "../components/design-provider";
import { restoreConversationDock, saveConversationDock } from "./persisted-conversation-dock";
import { DockWindowContext, reportDockDrafts, windowTabs } from "./electron-dock";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Actions,
  DockLocation,
  Layout,
  TabNode,
  TabSetNode,
  type Action,
  Model,
  showPopupMenu,
} from "flexlayout-react";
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
  layoutOwner?: string;
  restoreReady?: boolean;
  conversations: readonly Conversation[];
  navigationToken: unknown;
  requestedConversationId?: string;
  selectedConversationId?: string;
  onSelect(conversationId: string): void;
  onEmpty?(): void;
  onCloseConversation(conversationId: string, detached?: boolean): void;
  draftCount?: { total(): number; has(id: string): boolean; subscribe(callback: () => void): () => void };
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
  const [dragTab, setDragTab] = useState<string>();
  const closingDetached = useRef(new Set<string>());
  const updateCounts = () => {
    const drafts = live.current.draftCount;
    if (dock.nativeWindows && drafts) reportDockDrafts(dock, drafts.has, drafts.total());
  };
  useEffect(() => {
    if (!dock.nativeWindows) return;
    updateCounts();
    const unsubscribe = live.current.draftCount?.subscribe(updateCounts);
    return () => {
      unsubscribe?.();
      window.cwbDockWindows?.counts(dock.identity, 0, {});
    };
  }, [dock]);
  const internalNavigation = useRef<string | undefined>(undefined);
  const programmatic = useRef(false);
  const handled = useRef<unknown>(Symbol("unhandled"));
  const restored = useRef(false);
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
    if (dock.nativeWindows && live.current.layoutOwner)
      saveConversationDock(live.current.layoutOwner, dock, live.current.conversations);
    setRevision((value) => value + 1);
  };
  useEffect(() => {
    if (restored.current || !dock.nativeWindows || !props.layoutOwner || !props.restoreReady) return;
    restored.current = true;
    const panel = restoreConversationDock(props.layoutOwner, dock, conversations);
    if (panel && !requestedConversationId) {
      internalNavigation.current = panel.conversationId;
      props.onSelect(panel.conversationId);
    }
    setRevision((value) => value + 1);
  }, [dock, props.layoutOwner, props.restoreReady, conversations]);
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
    updateCounts();
    if (dock.nativeWindows && live.current.layoutOwner)
      saveConversationDock(live.current.layoutOwner, dock, live.current.conversations);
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
      if (closed?.kind === "conversation")
        current.onCloseConversation(closed.conversationId, closingDetached.current.delete(closed.id));
    }
    if (
      dock.nativeWindows &&
      current.visible &&
      action.type === Actions.DELETE_TAB &&
      ![...dock.panels.keys()].some((id) => dock.model.getNodeById(id) instanceof TabNode)
    )
      current.onEmpty?.();
    if (current.visible && panel && current.selectedConversationId !== panel.conversationId) {
      internalNavigation.current = panel.conversationId;
      current.onSelect(panel.conversationId);
    }
  };
  const transferLabel = (node: TabNode) =>
    node.getLayoutId() === Model.MAIN_LAYOUT_ID ? "移出到独立窗口" : "移回主窗口";
  const transfer = (node: TabNode) => {
    if (node.getLayoutId() === Model.MAIN_LAYOUT_ID) {
      dock.model.doAction(Actions.popoutTab(node.getId(), "window"));
      return;
    }
    const target = dock.model.getActiveTabset() ?? dock.model.getFirstTabSet() ?? dock.model.getRootRow();
    if (!target) return;
    dock.model.doAction(Actions.moveNode(node.getId(), target.getId(), DockLocation.CENTER, -1, true));
    const panel = dock.panels.get(node.getId());
    if (panel) live.current.onSelect(panel.conversationId);
    window.cwbDockWindows?.focus(null);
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
      onDragStartCapture={(event) => {
        if (!dock.nativeWindows) return;
        const tab = (event.target as HTMLElement).closest("[role=tab]");
        const id = tab?.querySelector<HTMLElement>("[data-cwb-tab]")?.dataset.cwbTab;
        if (id) setDragTab(id);
      }}
      onDragEndCapture={() => setDragTab(undefined)}
    >
      <div className="conversation-dock-toolbar">
        {dragTab && (
          <span
            className="dock-detach-target"
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
            }}
            onDrop={(event) => {
              event.preventDefault();
              event.stopPropagation();
              const node = dock.model.getNodeById(dragTab);
              if (node instanceof TabNode && node.getLayoutId() === Model.MAIN_LAYOUT_ID)
                dock.model.doAction(Actions.popoutTab(dragTab, "window"));
              setDragTab(undefined);
            }}
          >
            拖到此处打开独立窗口
          </span>
        )}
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
            supportsPopout={dock.nativeWindows}
            popoutURL="cwb://workbench/dock-window.html"
            popoutWindowName="CWB Workbench"
            popoutClassName="conversation-dock workspace-dock"
            renderPopoutContent={
              dock.nativeWindows
                ? ({ children, popoutDocument, layout }) => (
                    <PopoutDesignProvider target={popoutDocument} dark={dark}>
                      <div className="dock-popout-header">
                        <Button
                          htmlType="button"
                          theme="borderless"
                          type="tertiary"
                          onClick={() => window.cwbDockWindows?.close(layout.getLayoutId())}
                        >
                          关闭独立窗口
                        </Button>
                      </div>
                      {children}
                    </PopoutDesignProvider>
                  )
                : undefined
            }
            onRenderTab={
              dock.nativeWindows
                ? (node, values) => {
                    values.content = <span data-cwb-tab={node.getId()}>{values.content}</span>;
                    values.buttons.push(
                      <button
                        type="button"
                        key="detach"
                        className="dock-window-action"
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          transfer(node);
                        }}
                        aria-label={transferLabel(node)}
                      >
                        {node.getLayoutId() === Model.MAIN_LAYOUT_ID ? "↗" : "↙"}
                      </button>,
                    );
                  }
                : undefined
            }
            onContextMenu={
              dock.nativeWindows
                ? (node, event) => {
                    if (!(node instanceof TabNode)) return;
                    event.preventDefault();
                    const anchor = event.currentTarget as HTMLElement;
                    showPopupMenu({
                      anchor: { x: event.clientX, y: event.clientY },
                      container: node.getLayoutRef() ?? anchor.ownerDocument.body,
                      returnFocusTo: anchor,
                      items: [{ key: "transfer-window", label: transferLabel(node), onSelect: () => transfer(node) }],
                      onClose: () => {},
                    });
                  }
                : undefined
            }
            onPopoutOpen={
              dock.nativeWindows
                ? (layout, popout, document) => {
                    const selected = dock.model.getActiveTabset(layout.getLayoutId())?.getSelectedNode();
                    document.title = selected?.getName() || "CWB Workbench";
                    popout.addEventListener("resize", () => {
                      const owner = live.current.layoutOwner;
                      if (owner) saveConversationDock(owner, dock, live.current.conversations);
                    });
                  }
                : undefined
            }
            onPopoutClose={
              dock.nativeWindows
                ? (layout) => {
                    for (const node of windowTabs(layout)) {
                      const panel = dock.panels.get(node.getId());
                      if (panel?.kind === "conversation") live.current.onCloseConversation(panel.conversationId, true);
                      dock.panels.delete(node.getId());
                      dock.model.doAction(Actions.deleteTab(node.getId()));
                    }
                  }
                : undefined
            }
            i18nTranslator={(key) =>
              key === "flexlayout.ui.menu.popout" || key === "flexlayout.ui.popout.tab"
                ? "移出到独立窗口"
                : workspaceDockTranslation(key)
            }
            onAction={(action) => {
              if (dock.nativeWindows && action.type === Actions.CLOSE_POPOUT) {
                // If Electron declined to open the window, return its still-live tabs to the main dock.
                const orphaned: TabNode[] = [];
                dock.model.visitNodes((node) => {
                  if (node instanceof TabNode && node.getLayoutId() === action.data.layoutId) orphaned.push(node);
                });
                if (orphaned.length)
                  queueMicrotask(() => {
                    const target = dock.model.getActiveTabset() ?? dock.model.getRootRow();
                    if (!target) return;
                    for (const node of orphaned)
                      if (dock.model.getNodeById(node.getId()) === node)
                        dock.model.doAction(
                          Actions.moveNode(node.getId(), target.getId(), DockLocation.CENTER, -1, true),
                        );
                  });
                return;
              }
              if (!dock.allow(action)) return;
              if (dock.nativeWindows && action.type === Actions.DELETE_TAB) {
                const node = dock.model.getNodeById(action.data.node);
                const panel = dock.panels.get(action.data.node);
                if (
                  node instanceof TabNode &&
                  node.getLayoutId() !== Model.MAIN_LAYOUT_ID &&
                  panel?.kind === "conversation"
                ) {
                  if (
                    live.current.draftCount?.has(panel.conversationId) &&
                    !node.getWindow()?.confirm("关闭此标签将丢弃 1 份未发送草稿。已提交任务继续运行。")
                  )
                    return;
                  closingDetached.current.add(panel.id);
                }
              }
              return action;
            }}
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
  return (
    <DockWindowContext.Provider value={node.getLayoutId()}>
      {presentation.render(
        panel,
        (presentation.visible || node.getLayoutId() !== Model.MAIN_LAYOUT_ID) &&
          parent instanceof TabSetNode &&
          parent.getSelectedNode() === node,
      )}
    </DockWindowContext.Provider>
  );
}
