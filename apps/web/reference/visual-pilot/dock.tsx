import { BookOpen, Globe2, MessageSquare, PanelLeft, Users } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import * as ContextMenu from "@radix-ui/react-context-menu";
import { Actions, DockLocation, Layout, Model, TabNode, type ModelLayout } from "flexlayout-react";
import "flexlayout-react/style/combined.css";

export type PilotTabKind = "chat" | "groups" | "knowledge" | "browser";
export type PilotTab = { kind: PilotTabKind; entity: string; title: string };

export function createPilotDock(initial: PilotTab) {
  return Model.fromJson({
    global: { tabSetEnableMaximize: false, tabEnablePopout: true, tabEnablePopoutIcon: false },
    borders: [],
    layout: {
      type: "row",
      children: [
        {
          type: "tabset",
          children: [tabJson(initial, tabId(initial))],
        },
      ],
    },
  });
}

function tabId(tab: PilotTab) {
  return tab.kind + ":" + tab.entity;
}

function tabJson(tab: PilotTab, id?: string) {
  return {
    type: "tab",
    component: "pilot",
    id,
    name: tab.title,
    config: tab,
    enableWindowReMount: tab.kind === "chat",
  };
}

export function openPilotTab(model: Model, tab: PilotTab, layoutId?: string, extra = false, replace = false) {
  const id = tabId(tab);
  let existing = extra ? undefined : model.getNodeById(id);
  if (!extra && !existing)
    model.visitNodes((node) => {
      if (!existing && node instanceof TabNode && tabId(node.getConfig()) === id) existing = node;
    });
  if (existing) {
    model.doAction(Actions.selectTab(existing.getId()));
    const window = existing.getWindow();
    if (window && window !== globalThis.window) window.focus();
    return;
  }
  const target = model.getActiveTabset(layoutId) ?? model.getFirstTabSet(model.getRootRow(layoutId));
  if (!target) return;
  const before = replace ? target.getSelectedNode() : undefined;
  const index = before ? target.getSelected() : -1;
  const opened = model.doAction(
    Actions.addTab(tabJson(tab, extra ? undefined : id), target.getId(), DockLocation.CENTER, index, true),
  );
  if (opened && before) model.doAction(Actions.deleteTab(before.getId()));
}

export function OpenInTab({ children, open }: { children: ReactNode; open: () => void }) {
  const [body, setBody] = useState<HTMLElement>();
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          className="pilot-tab-target"
          onAuxClick={(event) => {
            if (event.button === 1) {
              event.preventDefault();
              open();
            }
          }}
          ref={(element) => {
            if (element) setBody(element.ownerDocument.body);
          }}
        >
          {children}
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal container={body}>
        <ContextMenu.Content className="pilot-message-menu">
          <ContextMenu.Item onSelect={open}>在新标签打开</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

function TabMenu({ node, children }: { node: TabNode; children: ReactNode }) {
  const [container, setContainer] = useState<HTMLElement>();
  const model = node.getModel();
  const popout = node.getLayoutId() !== model.getRootRow()?.getLayoutId();
  const split = (side: DockLocation) => {
    const target = node.getParent();
    if (target) model.doAction(Actions.moveNode(node.getId(), target.getId(), side, -1, true));
  };
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <span
          className="pilot-tab-title"
          ref={(element) => {
            if (element) setContainer(element.ownerDocument.body);
          }}
        >
          {children}
        </span>
      </ContextMenu.Trigger>
      <ContextMenu.Portal container={container}>
        <ContextMenu.Content className="pilot-message-menu">
          {popout ? (
            <ContextMenu.Item
              onSelect={() => {
                const target = model.getActiveTabset() ?? model.getFirstTabSet();
                if (target)
                  model.doAction(Actions.moveNode(node.getId(), target.getId(), DockLocation.CENTER, -1, true));
              }}
            >
              移回主窗口
            </ContextMenu.Item>
          ) : (
            <ContextMenu.Item onSelect={() => model.doAction(Actions.popoutTab(node.getId()))}>
              移出独立窗口
            </ContextMenu.Item>
          )}
          <ContextMenu.Item onSelect={() => openPilotTab(model, node.getConfig(), node.getLayoutId(), true)}>
            复制为新标签
          </ContextMenu.Item>
          <ContextMenu.Item onSelect={() => split(DockLocation.LEFT)}>向左分栏</ContextMenu.Item>
          <ContextMenu.Item onSelect={() => split(DockLocation.RIGHT)}>向右分栏</ContextMenu.Item>
          <ContextMenu.Item onSelect={() => split(DockLocation.TOP)}>向上分栏</ContextMenu.Item>
          <ContextMenu.Item onSelect={() => split(DockLocation.BOTTOM)}>向下分栏</ContextMenu.Item>
          <ContextMenu.Item onSelect={() => model.doAction(Actions.deleteTab(node.getId()))}>关闭标签</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

const popupSections = {
  chat: { label: "会话", icon: MessageSquare },
  groups: { label: "群聊", icon: Users },
  knowledge: { label: "知识库", icon: BookOpen },
  browser: { label: "浏览器", icon: Globe2 },
};

function PopupChrome({
  children,
  items,
  open,
}: {
  children: ReactNode;
  items: PilotTab[];
  open: (tab: PilotTab) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [section, setSection] = useState<PilotTabKind>("chat");
  return (
    <div className="pilot-popup">
      <div className="pilot-popup-bar">
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <PanelLeft size={14} />
          {expanded ? "隐藏导航" : "显示导航"}
        </button>
      </div>
      <div className="pilot-popup-content">
        {expanded && (
          <>
            <nav className="pilot-rail" aria-label="独立窗口功能">
              {(Object.keys(popupSections) as PilotTabKind[]).map((kind) => {
                const { icon: Icon, label } = popupSections[kind];
                return (
                  <button
                    key={kind}
                    type="button"
                    title={label}
                    aria-label={label}
                    aria-current={section === kind ? "page" : undefined}
                    onClick={() => setSection(kind)}
                  >
                    <Icon size={17} />
                  </button>
                );
              })}
            </nav>
            <nav className="pilot-popup-nav" aria-label="独立窗口导航">
              <div className="pilot-nav-label">{popupSections[section].label}</div>
              {items
                .filter((item) => item.kind === section)
                .map((item) => (
                  <button className="pilot-nav-item" key={tabId(item)} onClick={() => open(item)}>
                    {item.title}
                  </button>
                ))}
            </nav>
          </>
        )}
        <div className="pilot-dock-region">{children}</div>
      </div>
    </div>
  );
}

export function PilotDock({
  model,
  factory,
  items,
  status,
  dark,
  onChange,
  newChat,
}: {
  model: Model;
  factory: (tab: PilotTab, node: TabNode) => ReactNode;
  items: PilotTab[];
  status: (tab: PilotTab) => string | undefined;
  dark: boolean;
  onChange: () => void;
  newChat: () => void;
}) {
  const [dragging, setDragging] = useState<string>();
  const [popouts, setPopouts] = useState<Document[]>([]);
  useEffect(() => {
    for (const document of popouts) document.documentElement.classList.toggle("dark", dark);
  }, [dark, popouts]);
  const closePopup = (layout: ModelLayout) => {
    const ids: string[] = [];
    layout.visitNodes((node) => {
      if (node instanceof TabNode) ids.push(node.getId());
    });
    for (const id of ids) model.doAction(Actions.deleteTab(id));
  };
  function dropZone(layoutId: string) {
    const node = dragging ? model.getNodeById(dragging) : undefined;
    if (!node || node.getLayoutId() !== layoutId) return null;
    const main = layoutId === Model.MAIN_LAYOUT_ID;
    return (
      <div
        className="pilot-popup-drop"
        onDragOver={(event) => {
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = "move";
        }}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          // FlexLayout clears its drag overlay on dragend, which needs the source tab to remain mounted.
          window.setTimeout(() => {
            setDragging(undefined);
            if (main) {
              model.doAction(Actions.popoutTab(node.getId()));
            } else {
              const target = model.getActiveTabset() ?? model.getFirstTabSet();
              if (target) model.doAction(Actions.moveNode(node.getId(), target.getId(), DockLocation.CENTER, -1, true));
            }
          }, 0);
        }}
      >
        {main ? "拖到此处移出独立窗口" : "拖到此处移回主窗口"}
      </div>
    );
  }
  return (
    <div
      className="pilot-dock-region conversation-dock"
      data-dark={dark || undefined}
      onDragStartCapture={(event) => {
        const element = event.target as HTMLElement;
        const id = element.closest('[role="tab"]')?.querySelector<HTMLElement>("[data-pilot-tab]")?.dataset.pilotTab;
        if (id) setDragging(id);
      }}
      onDragEndCapture={() => setDragging(undefined)}
    >
      <Layout
        model={model}
        onModelChange={onChange}
        supportsPopout
        popoutClassName="pilot-dock-popout"
        factory={(node) => factory(node.getConfig(), node)}
        popoutURL={new URL("./pilot-window.html", window.location.href).href}
        onTabSetPlaceHolder={() => (
          <div className="pilot-dock-empty">
            <p>当前窗口没有打开的标签</p>
            <button type="button" onClick={newChat}>
              新建会话
            </button>
          </div>
        )}
        onPopoutOpen={(_, window, document) => {
          const { availWidth, availHeight } = window.screen;
          const width = Math.min(availWidth, Math.max(820, window.outerWidth));
          const height = Math.min(availHeight, Math.max(600, window.outerHeight));
          if (width && height && (width !== window.outerWidth || height !== window.outerHeight))
            window.resizeTo(width, height);
          setPopouts((open) => [...open, document]);
        }}
        onPopoutClose={(layout, _, closedDocument) => {
          setPopouts((open) => open.filter((document) => document !== closedDocument));
          closePopup(layout);
        }}
        renderPopoutContent={({ layout, children: content }) => (
          <PopupChrome items={items} open={(tab) => openPilotTab(model, tab, layout.getLayoutId(), true)}>
            {content}
            {dropZone(layout.getLayoutId())}
          </PopupChrome>
        )}
        onAuxMouseClick={(node, event) => {
          if (event.button === 1 && node instanceof TabNode) model.doAction(Actions.deleteTab(node.getId()));
        }}
        onRenderTab={(node, values) => {
          const tab: PilotTab = node.getConfig();
          const marker = status(tab);
          values.content = (
            <TabMenu node={node}>
              <span data-pilot-tab={node.getId()}>
                {node.getName() !== tab.title
                  ? node.getName()
                  : (items.find((item) => tabId(item) === tabId(tab))?.title ?? tab.title)}
              </span>
              {marker && <i className="pilot-tab-indicator" title={marker} aria-label={marker} data-status={marker} />}
            </TabMenu>
          );
        }}
      />
      {dropZone(Model.MAIN_LAYOUT_ID)}
    </div>
  );
}
