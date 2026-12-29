import { NativeWorkspaceRailContext, type NativeWorkspaceRail } from "./native-workspace-rail";
import { workbenchName } from "@cwb/desktop-contracts";
import { presentationClasses } from "../components/ui/color-classes";
import { Activity, ArrowDownLeft, ArrowUpRight, FolderTree, GitBranch, History } from "lucide-react";
import { Empty, EmptyDescription, EmptyHeader } from "../components/ui/empty";
import { IconButton } from "../components/ui/icon-button";
import { PortalContainer } from "../components/ui/portal-container";
import { PopoutDesignProvider } from "../components/design-provider";
import { restoreConversationDock, saveConversationDock } from "./persisted-conversation-dock";
import { DockWindowContext, reportDockDrafts, windowTabs } from "./electron-dock";
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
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
import { Button } from "../components/ui/button";
import { dockGroups } from "./dock-model";
import type { ConversationDockModel, DockPanel, OpenDockPanel, WorkbenchSurface } from "./conversation-dock";
import { workspaceDockTranslation } from "../features/workspace/dock";
import { ConversationStatusLabels, conversationStatus } from "../navigation/conversation-status";
import styles from "./flexlayout.module.css";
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
  pendingConversationIds?: ReadonlySet<string>;
  requestedSurface?: WorkbenchSurface;
  onSelectSurface?(surface: WorkbenchSurface, alreadyAllowed?: boolean): void | boolean | Promise<boolean>;
  onBeforeCloseSurface?(surface: WorkbenchSurface): boolean;
  renderSurface?(
    surface: WorkbenchSurface,
    active: boolean,
    detached: boolean,
    rename: (title: string, entity?: string) => void,
    tabId: string,
    close: () => void,
  ): ReactNode;
  onSelect(conversationId: string, alreadyAllowed?: boolean): void | boolean | Promise<boolean>;
  onEmpty?(alreadyAllowed?: boolean): void | boolean | Promise<boolean>;
  onCloseConversation(conversationId: string, detached?: boolean): void;
  draftCount?: { total(): number; has(id: string): boolean; subscribe(callback: () => void): () => void };
  renderPanel(panel: DockPanel, active: boolean, open: OpenDockPanel): ReactNode;
}
interface Presentation {
  visible: boolean;
  revision: number;
  render(panel: DockPanel, active: boolean): ReactNode;
  renderSurface?: Props["renderSurface"];
  nativeRail(id: string, value?: NativeWorkspaceRail): void;
  closeSurface(id: string): void;
  identifySurface(node: TabNode, surface: WorkbenchSurface, title: string, entity?: string): void;
}
const PresentationContext = createContext<Presentation | undefined>(undefined);
const tools = [
  { kind: "files", icon: FolderTree },
  { kind: "git", icon: GitBranch },
  { kind: "history", icon: History },
  { kind: "activity", icon: Activity },
] as const;
const labels = { conversation: "会话", files: "文件", git: "Git", history: "历史", activity: "活动与审批" };
function selectedPopoutTab(model: Model, layoutId: string) {
  return (model.getActiveTabset(layoutId) ?? dockGroups(model, layoutId)[0])?.getSelectedNode();
}

function PopoutTitle({ document, title }: { document: Document; title?: string }) {
  useLayoutEffect(() => {
    document.title = title || workbenchName;
  }, [document, title]);
  return null;
}

/** Source-independent library presentation. Business clients and route ownership stay with callers. */
export function ConversationDockView(props: Props) {
  const { dock, visible, dark, conversations, navigationToken, requestedConversationId, selectedConversationId } =
    props;
  const [revision, setRevision] = useState(0);
  const [dragTab, setDragTab] = useState<string>();
  const rails = useRef(new Map<string, NativeWorkspaceRail>());
  const nativeRail = useCallback((id: string, value?: NativeWorkspaceRail) => {
    if (value) rails.current.set(id, value);
    else rails.current.delete(id);
    setRevision((current) => current + 1);
  }, []);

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
  const internalSurface = useRef<WorkbenchSurface>(undefined);
  const internalNavigation = useRef<string | undefined>(undefined);
  const programmatic = useRef(false);
  const handled = useRef<unknown>(Symbol("unhandled"));
  const restored = useRef(false);
  const live = useRef(props);
  live.current = props;
  const persist = () => {
    const { layoutOwner, restoreReady, conversations } = live.current;
    if (dock.nativeWindows && layoutOwner && restored.current && restoreReady)
      saveConversationDock(layoutOwner, dock, conversations);
  };
  const open = (conversationId: string, kind: Parameters<OpenDockPanel>[0], filePath?: string) => {
    const conversation = live.current.conversations.find((value) => value.id === conversationId && !value.purpose);
    if (!conversation) return;
    programmatic.current = true;
    try {
      dock.open(conversationId, filePath ? "file" : kind, conversation.title, filePath);
    } finally {
      programmatic.current = false;
    }
    persist();
    setRevision((value) => value + 1);
  };
  useEffect(() => {
    if (restored.current || !dock.nativeWindows || !props.layoutOwner || !props.restoreReady) return;
    restored.current = true;
    const panel = restoreConversationDock(props.layoutOwner, dock, conversations);
    if (panel && !requestedConversationId && !props.requestedSurface) {
      if ("conversationId" in panel) {
        internalNavigation.current = panel.conversationId;
        props.onSelect(panel.conversationId);
      } else {
        internalSurface.current = panel;
        props.onSelectSurface?.(panel);
      }
    }
    setRevision((value) => value + 1);
  }, [dock, props.layoutOwner, props.restoreReady, conversations]);
  useEffect(() => {
    if (handled.current === navigationToken) return;
    if (!requestedConversationId) {
      handled.current = navigationToken;
      const surface = props.requestedSurface;
      if (surface) {
        if (internalSurface.current?.kind === surface.kind && internalSurface.current?.entity === surface.entity) {
          internalSurface.current = undefined;
          return;
        }
        programmatic.current = true;
        try {
          dock.showSurface(surface);
        } finally {
          programmatic.current = false;
        }
        setRevision((value) => value + 1);
      }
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
  }, [navigationToken, requestedConversationId, conversations, props.requestedSurface]);
  const nativeTabset = useRef<string>(undefined);
  useLayoutEffect(() => {
    const requested = props.requestedSurface;
    const current = dock.model.getMaximizedTabset();
    const tab = requested?.native ? dock.model.getActiveTabset()?.getSelectedNode() : undefined;
    const group = tab && dock.surfaces.get(tab.getId())?.kind === "browser" ? tab.getParent() : undefined;
    if (group instanceof TabSetNode && group !== current && dockGroups(dock.model).length > 1) {
      nativeTabset.current = group.getId();
      dock.model.doAction(Actions.maximizeToggle(group.getId()));
    } else if (!requested?.native && nativeTabset.current) {
      const previous = nativeTabset.current;
      nativeTabset.current = undefined;
      if (current?.getId() === previous) dock.model.doAction(Actions.maximizeToggle(previous));
    }
  }, [dock, props.requestedSurface?.native, revision]);
  useLayoutEffect(() => {
    // Route navigation opens the selected chat in the same model before tool restoration.
    programmatic.current = true;
    let changed: boolean;
    try {
      const conversation = props.requestedSurface
        ? undefined
        : conversations.find(({ id }) => id === selectedConversationId);
      changed = dock.updateAutomaticWorkspace(conversation?.id, conversation?.title);
    } finally {
      programmatic.current = false;
    }
    if (!changed) return;
    persist();
    setRevision((value) => value + 1);
  }, [dock, selectedConversationId, props.requestedSurface?.kind, revision]);
  const activeSurface = props.requestedSurface;
  useEffect(() => {
    if (!activeSurface?.entity || (activeSurface.kind !== "groups" && activeSurface.kind !== "project")) return;
    const matches = [...dock.surfaces].filter(
      ([, surface]) => surface.kind === activeSurface.kind && surface.entity === activeSurface.entity,
    );
    for (const [id] of matches) {
      const node = dock.model.getNodeById(id);
      if (node instanceof TabNode && node.getName() !== activeSurface.title)
        dock.model.doAction(Actions.renameTab(id, activeSurface.title));
    }
  }, [dock, activeSurface?.kind, activeSurface?.entity, activeSurface?.title]);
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
  const followsConversation = (node: TabNode) => {
    const panel = dock.panels.get(node.getId());
    return (
      panel?.automatic &&
      node.getLayoutId() === Model.MAIN_LAYOUT_ID &&
      (!!props.requestedSurface || panel.conversationId !== props.selectedConversationId)
    );
  };
  const manual = (id: string) => {
    const panel = dock.panels.get(id);
    if (panel?.automatic) dock.panels.set(id, { ...panel, automatic: undefined });
  };
  const selectionAttempt = useRef(0);
  const approvedClose = useRef<string>(undefined);
  const changed = (_model: Model, action: Action) => {
    if (action.type === Actions.MOVE_NODE) manual(action.data.fromNode);
    if (action.type === Actions.POPOUT_TAB) manual(action.data.node);
    updateCounts();
    persist();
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
    const surface = selected && dock.surfaces.get(selected.getId());
    const current = live.current;
    const attempt = ++selectionAttempt.current;
    const allowed = action.type === Actions.DELETE_TAB && approvedClose.current === action.data.node;
    approvedClose.current = undefined;
    const restoreOnCancellation = (request: void | boolean | Promise<boolean>) => {
      if (request === undefined) return;
      void Promise.resolve(request).then((accepted) => {
        if (
          accepted ||
          attempt !== selectionAttempt.current ||
          current.navigationToken !== live.current.navigationToken
        )
          return;
        internalNavigation.current = undefined;
        internalSurface.current = undefined;
        const requested = current.requestedSurface;
        const previous = requested
          ? [...dock.surfaces].find(
              ([, value]) => value.kind === requested.kind && value.entity === requested.entity,
            )?.[0]
          : [...dock.panels].find(
              ([, value]) => value.conversationId === current.selectedConversationId && value.kind === "conversation",
            )?.[0];
        if (!previous || !(dock.model.getNodeById(previous) instanceof TabNode)) return;
        programmatic.current = true;
        try {
          dock.model.doAction(Actions.selectTab(previous));
        } finally {
          programmatic.current = false;
        }
        setRevision((value) => value + 1);
      });
    };
    if (action.type === Actions.DELETE_TAB) {
      const closedSurface = dock.surfaces.has(action.data.node);
      dock.surfaces.delete(action.data.node);
      const closed = dock.panels.get(action.data.node);
      if (closed?.kind === "file") dock.panels.delete(closed.id);
      if (closed?.kind === "conversation")
        current.onCloseConversation(closed.conversationId, closingDetached.current.delete(closed.id));
      if (
        current.visible &&
        (dock.nativeWindows || closedSurface) &&
        ![...dock.panels.keys(), ...dock.surfaces.keys()].some((id) => dock.model.getNodeById(id) instanceof TabNode)
      )
        current.onEmpty?.(allowed);
    }
    if (
      current.visible &&
      surface &&
      (surface.kind !== current.requestedSurface?.kind || surface.entity !== current.requestedSurface?.entity)
    ) {
      internalSurface.current = surface;
      restoreOnCancellation(current.onSelectSurface?.(surface, allowed));
    }
    if (current.visible && panel && panel.kind !== "file" && current.selectedConversationId !== panel.conversationId) {
      internalNavigation.current = panel.conversationId;
      restoreOnCancellation(current.onSelect(panel.conversationId, allowed));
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
    if (panel && panel.kind !== "file") live.current.onSelect(panel.conversationId);
    const surface = dock.surfaces.get(node.getId());
    if (surface) live.current.onSelectSurface?.(surface);
    window.cwbDockWindows?.focus(null);
  };
  const workspaceRail = (layoutId: string) => {
    const active =
      layoutId === Model.MAIN_LAYOUT_ID
        ? dock.model.getActiveTabset(layoutId)?.getSelectedNode()
        : selectedPopoutTab(dock.model, layoutId);
    const panel = active && dock.panels.get(active.getId());
    const nativeTool = active && rails.current.get(active.getId());
    if (!panel && !nativeTool) return;
    return (
      <div
        className="dock-workspace-rail flex shrink-0 flex-col items-center gap-1 overflow-y-auto px-1 py-1"
        role="group"
        aria-label="打开此会话工作区"
      >
        {tools.map(({ kind, icon: Icon }) => {
          const selected = (nativeTool?.selected ?? panel?.kind) === kind;
          return (
            <IconButton
              key={kind}
              label={labels[kind]}
              icon={<Icon />}
              aria-pressed={selected}
              tooltip
              onClick={(event) => {
                if (nativeTool) nativeTool.choose(kind, event.currentTarget);
                else if (panel) {
                  if (selected && panel.automatic) dock.model.doAction(Actions.deleteTab(panel.id));
                  else open(panel.conversationId, kind);
                }
              }}
            />
          );
        })}
      </div>
    );
  };
  const mainRail = workspaceRail(Model.MAIN_LAYOUT_ID);
  return (
    <section
      hidden={!visible}
      className={`conversation-dock workspace-dock relative flex min-h-0 min-w-0 flex-1 flex-col hidden:hidden ${styles.adapter} ${dockGroups(dock.model).length > 1 ? "is-split" : ""} flexlayout__theme_${dark ? "dark" : "light"}`}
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
      {dragTab && (
        <div
          className={`absolute end-0 bottom-0 z-[var(--context-menu-layer)] flex flex-wrap items-center gap-2 px-3 py-1 ${presentationClasses.caption}`}
        >
          <span
            className={`px-2 py-1 ${presentationClasses.dropTarget}`}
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
        </div>
      )}
      {dockGroups(dock.model).every((group) => group.getChildren().length === 0) && (
        <Empty className="flex-none">
          <EmptyHeader>
            <EmptyDescription role="status">没有打开的标签。从导航选择会话，或重新打开当前会话。</EmptyDescription>
          </EmptyHeader>
          {selectedConversationId && (
            <Button type="button" variant="outline" onClick={() => open(selectedConversationId, "conversation")}>
              重新打开当前会话
            </Button>
          )}
        </Empty>
      )}
      <PresentationContext.Provider
        value={{
          visible,
          revision,
          renderSurface: props.renderSurface,
          nativeRail,
          closeSurface: (id) => dock.model.doAction(Actions.deleteTab(id)),
          identifySurface(node, surface, title, entity) {
            if (entity && surface.entity !== entity) {
              const existing = [...dock.surfaces].find(
                ([id, other]) => id !== node.getId() && other.kind === surface.kind && other.entity === entity,
              );
              if (existing) {
                dock.model.doAction(Actions.selectTab(existing[0]));
                dock.model.doAction(Actions.deleteTab(node.getId()));
                return;
              }
              dock.surfaces.set(node.getId(), { ...surface, title, entity });
              persist();
              setRevision((value) => value + 1);
            }
            if (node.getName() !== title) dock.model.doAction(Actions.renameTab(node.getId(), title));
          },
          render: (panel, active) =>
            props.renderPanel(panel, active, (kind, filePath) => open(panel.conversationId, kind, filePath)),
        }}
      >
        <div className="flex min-h-0 min-w-0 flex-1">
          <div className="flex min-h-0 min-w-0 flex-1 overflow-x-auto">
            <div
              className={`workspace-dock-grid relative min-h-0 min-w-0 flex-1 in-[.is-split]:min-w-[min(var(--dock-content-min-width),100%)] ${styles.grid}`}
            >
              <Layout
                model={dock.model}
                supportsPopout={dock.nativeWindows}
                popoutURL="cwb://workbench/dock-window.html"
                popoutWindowName={workbenchName}
                popoutClassName={`conversation-dock workspace-dock absolute inset-0 flex min-h-0 min-w-0 flex-1 flex-col ${styles.adapter}`}
                renderPopoutContent={
                  dock.nativeWindows
                    ? ({ children, popoutDocument, layout }) => (
                        <PopoutDesignProvider target={popoutDocument} dark={dark}>
                          <PopoutTitle
                            document={popoutDocument}
                            title={selectedPopoutTab(dock.model, layout.getLayoutId())?.getName()}
                          />
                          <div className={`dock-popout-shell absolute inset-0 flex flex-col ${styles.popout}`}>
                            <div
                              className={`dock-popout-header flex flex-none items-start justify-between gap-2 px-2 ${presentationClasses.navigationSurface}`}
                            >
                              <details className="me-auto min-w-0 flex-1">
                                <Button asChild size="sm" variant="ghost">
                                  <summary className="cursor-pointer">标签导航</summary>
                                </Button>
                                <nav
                                  aria-label="独立窗口标签"
                                  className="flex max-h-48 min-w-0 flex-wrap items-center gap-1.5 overflow-auto"
                                >
                                  {windowTabs(layout).map((tab) => (
                                    <Button
                                      key={tab.getId()}
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      className="min-w-0 max-w-full justify-start"
                                      title={tab.getName()}
                                      aria-pressed={selectedPopoutTab(dock.model, layout.getLayoutId()) === tab}
                                      onClick={(event) => {
                                        dock.model.doAction(Actions.selectTab(tab.getId()));
                                        event.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    >
                                      <span className="min-w-0 truncate">{tab.getName()}</span>
                                    </Button>
                                  ))}
                                </nav>
                              </details>
                              <Button
                                type="button"
                                variant="ghost"
                                className="shrink-0"
                                onClick={() => window.cwbDockWindows?.close(layout.getLayoutId())}
                              >
                                关闭独立窗口
                              </Button>
                            </div>
                            <div className="dock-popout-with-rail relative flex min-h-0 min-w-0 flex-1">
                              <div
                                className={`workspace-dock-grid relative min-h-0 min-w-0 flex-1 in-[.is-split]:min-w-[min(var(--dock-content-min-width),100%)] ${styles.grid}`}
                              >
                                {children}
                              </div>
                              {workspaceRail(layout.getLayoutId())}
                            </div>
                          </div>
                        </PopoutDesignProvider>
                      )
                    : undefined
                }
                onRenderTab={(node, values) => {
                  const panel = dock.panels.get(node.getId());
                  const conversation =
                    panel?.kind === "conversation"
                      ? conversations.find(({ id }) => id === panel.conversationId)
                      : undefined;
                  values.content = (
                    <span
                      className="dock-tab-label flex min-w-0 items-center gap-1.5"
                      title={node.getName()}
                      data-cwb-tab={node.getId()}
                      data-cwb-hidden-auto={followsConversation(node) || undefined}
                    >
                      <span className="truncate">{values.content}</span>
                      {conversation && (
                        <ConversationStatusLabels
                          {...conversationStatus(conversation, props.pendingConversationIds ?? new Set())}
                        />
                      )}
                    </span>
                  );
                  if (dock.nativeWindows && (node.isEnablePopout() || node.getLayoutId() !== Model.MAIN_LAYOUT_ID))
                    values.buttons.push(
                      <IconButton
                        key="detach"
                        size="icon-sm"
                        tooltip
                        label={transferLabel(node)}
                        icon={node.getLayoutId() === Model.MAIN_LAYOUT_ID ? <ArrowUpRight /> : <ArrowDownLeft />}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          transfer(node);
                        }}
                      />,
                    );
                }}
                onContextMenu={(node, event) => {
                  if (!(node instanceof TabNode)) return;
                  event.preventDefault();
                  if (dock.surfaces.has(node.getId()) && !node.isEnableDrag()) return;
                  const anchor = event.currentTarget as HTMLElement;
                  const ownGroup = node.getParent();
                  if (!(ownGroup instanceof TabSetNode)) return;
                  const groups = dockGroups(dock.model, node.getLayoutId()).filter(
                    (group) => group !== ownGroup && !group.getTabNodes().every(followsConversation),
                  );
                  const moves = groups.map((group, index) => {
                    const operation = Actions.moveNode(node.getId(), group.getId(), DockLocation.CENTER, -1, true);
                    return {
                      key: group.getId(),
                      label: `移到分栏 · ${group.getSelectedNode()?.getName() ?? index + 1}`,
                      onSelect: () => dock.model.doAction(operation),
                    };
                  });
                  const splits = [
                    [DockLocation.TOP, "上方"],
                    [DockLocation.BOTTOM, "下方"],
                    [DockLocation.LEFT, "左侧"],
                    [DockLocation.RIGHT, "右侧"],
                  ] as const;
                  const target = ownGroup.getTabNodes().length > 1 ? ownGroup : groups[0];
                  const splitActions = target
                    ? splits.flatMap(([direction, label]) => {
                        const action = Actions.moveNode(node.getId(), target.getId(), direction, -1, true);
                        return dock.allow(action)
                          ? [{ key: label, label: `拆分到${label}`, onSelect: () => dock.model.doAction(action) }]
                          : [];
                      })
                    : [];
                  const windowItems = dock.nativeWindows
                    ? [{ key: "transfer-window", label: transferLabel(node), onSelect: () => transfer(node) }]
                    : [];
                  if (!moves.length && !splitActions.length && !windowItems.length) return;
                  showPopupMenu({
                    anchor: { x: event.clientX, y: event.clientY },
                    container: node.getLayoutRef() ?? anchor.ownerDocument.body,
                    returnFocusTo: anchor,
                    items: [...windowItems, ...moves, ...splitActions],
                    onClose: () => {},
                  });
                }}
                onPopoutOpen={
                  dock.nativeWindows
                    ? (_layout, popout) => {
                        popout.addEventListener("resize", persist);
                      }
                    : undefined
                }
                onPopoutClose={
                  dock.nativeWindows
                    ? (layout) => {
                        for (const node of windowTabs(layout)) {
                          const panel = dock.panels.get(node.getId());
                          if (panel?.kind === "conversation")
                            live.current.onCloseConversation(panel.conversationId, true);
                          dock.panels.delete(node.getId());
                          dock.surfaces.delete(node.getId());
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
                  if (action.type === Actions.DELETE_TAB) {
                    const surface = dock.surfaces.get(action.data.node);
                    const requested = live.current.requestedSurface;
                    if (surface && requested?.kind === surface.kind && requested.entity === surface.entity) {
                      if (live.current.onBeforeCloseSurface?.(surface) === false) return;
                      approvedClose.current = action.data.node;
                    }
                  }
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
                  const surface = dock.surfaces.get(node.getId());
                  if (surface) return <SurfacePane node={node} surface={surface} />;
                  return panel ? (
                    <DockPane node={node} panel={panel} hiddenAuto={!!followsConversation(node)} />
                  ) : (
                    <p>标签目标不可用。</p>
                  );
                }}
              />
            </div>
          </div>
          {mainRail}
        </div>
      </PresentationContext.Provider>
    </section>
  );
}
function DockPane({ node, panel, hiddenAuto }: { node: TabNode; panel: DockPanel; hiddenAuto: boolean }) {
  const presentation = useContext(PresentationContext)!;
  const parent = node.getParent();
  return (
    <PortalContainer.Provider value={() => node.getDocument()?.body}>
      <DockWindowContext.Provider value={node.getLayoutId()}>
        <div
          className={hiddenAuto ? "hidden" : "contents"}
          hidden={hiddenAuto}
          data-cwb-hidden-auto-pane={hiddenAuto || undefined}
        >
          {presentation.render(
            panel,
            !hiddenAuto &&
              (presentation.visible || node.getLayoutId() !== Model.MAIN_LAYOUT_ID) &&
              parent instanceof TabSetNode &&
              parent.getSelectedNode() === node,
          )}
        </div>
      </DockWindowContext.Provider>
    </PortalContainer.Provider>
  );
}

function SurfacePane({ node, surface }: { node: TabNode; surface: WorkbenchSurface }) {
  const { visible, renderSurface, identifySurface, nativeRail, closeSurface } = useContext(PresentationContext)!;
  const id = node.getId();
  const registerRail = useCallback((value?: NativeWorkspaceRail) => nativeRail(id, value), [nativeRail, id]);
  const parent = node.getParent();
  const detached = node.getLayoutId() !== Model.MAIN_LAYOUT_ID;
  const active = (visible || detached) && parent instanceof TabSetNode && parent.getSelectedNode() === node;
  return (
    <PortalContainer.Provider value={() => node.getDocument()?.body}>
      <DockWindowContext.Provider value={node.getLayoutId()}>
        <NativeWorkspaceRailContext.Provider value={registerRail}>
          {renderSurface?.(
            surface,
            active,
            detached,
            (title, entity) => identifySurface(node, surface, title, entity),
            node.getId(),
            () => closeSurface(node.getId()),
          )}
        </NativeWorkspaceRailContext.Provider>
      </DockWindowContext.Provider>
    </PortalContainer.Provider>
  );
}
