import type { NativeConversationRoute } from "../features/native-sessions/dock-navigation";
import { randomId } from "../random-id";
import {
  Actions,
  DockLocation,
  Model,
  Orientation,
  TabNode,
  TabSetNode,
  type Action,
  type IJsonModel,
} from "flexlayout-react";
import { dockGroups, allowWorkspaceDockAction } from "./dock-model";
import { workspacePanelKinds, type WorkspacePanelKind } from "./panel-identity";
export type DockPanelKind = "conversation" | "file" | WorkspacePanelKind;
export type OpenDockPanel = (kind: Exclude<DockPanelKind, "file">, filePath?: string) => void;
export interface DockPanel {
  id: string;
  conversationId: string;
  kind: DockPanelKind;
  filePath?: string;
  automatic?: boolean;
}
export const singletonSurfaceTitles = {
  cron: "计划任务",
  resources: "资源库",
  "agent-settings": "Agent 设置",
  devices: "设备",
  preferences: "默认设置",
} as const;

export function restrictedSurface(kind: WorkbenchSurface["kind"]) {
  return Object.hasOwn(singletonSurfaceTitles, kind);
}

export type WorkbenchSurface = {
  kind: "groups" | "knowledge" | "browser" | "project" | "native-conversation" | keyof typeof singletonSurfaceTitles;
  nativeRoute?: NativeConversationRoute;
  restoredNative?: true;
  entity?: string;
  native?: boolean;
  title: string;
};
export type AutomaticWorkspace = {
  tools: WorkspacePanelKind[];
  selected?: WorkspacePanelKind;
  width?: number;
  vertical?: { beside: WorkspacePanelKind; direction: "above" | "below"; share: number };
};
export function isWorkspaceTool(kind: unknown): kind is WorkspacePanelKind {
  return workspacePanelKinds.some((entry) => entry === kind);
}
const labels = { conversation: "会话", files: "文件", git: "Git", history: "历史", activity: "活动" };
/** Bridge-instance-owned tabs. Relative file paths stay in the private registry. */
export class ConversationDockModel {
  readonly identity = randomId();
  readonly nativeWindows = Boolean(globalThis.window?.cwbDockWindows);
  readonly panels = new Map<string, DockPanel>();
  readonly surfaces = new Map<string, WorkbenchSurface>();
  readonly parkedTools = new Map<string, AutomaticWorkspace>();
  private ids = new Map<string, string>();
  panelId(conversationId: string, kind: DockPanelKind, filePath?: string) {
    const key = JSON.stringify([kind, conversationId, filePath]);
    let id = this.ids.get(key);
    if (!id) this.ids.set(key, (id = randomId()));
    return id;
  }
  model = Model.fromJson({
    global: {
      tabEnablePopout: this.nativeWindows,
      tabEnableFloat: false,
      tabEnablePopoutIcon: false,
      tabEnableFloatIcon: false,
      tabEnableRename: false,
      tabEnablePin: false,
      tabEnableRenderOnDemand: true,
      tabSetEnableMaximize: false,
      tabSetEnableDrag: false,
    },
    borders: [],
    layout: { type: "row", children: [{ type: "tabset", id: "primary-left", children: [] }] },
  });
  constructor() {
    this.configure();
  }
  restoreModel(value: IJsonModel) {
    this.model = Model.fromJson(value);
    this.configure();
  }
  private configure() {
    this.model.setOnAllowDrop(
      (_drag, drop) =>
        drop.location === DockLocation.CENTER || dockGroups(this.model, drop.node.getLayoutId()).length < 64,
    );
  }
  allow(action: Action) {
    return (
      (this.nativeWindows && action.type === Actions.POPOUT_TAB && action.data.type === "window") ||
      allowWorkspaceDockAction(this.model, action, "four-way")
    );
  }
  showSurface(surface: WorkbenchSurface) {
    const entries = [...this.surfaces.entries()];
    const previous =
      entries.find(([, entry]) => entry.kind === surface.kind && entry.entity === surface.entity) ??
      (surface.nativeRoute &&
        entries.find(
          ([, entry]) =>
            entry.restoredNative &&
            entry.nativeRoute?.hostId === surface.nativeRoute?.hostId &&
            entry.nativeRoute?.nativeDeviceId === surface.nativeRoute?.nativeDeviceId &&
            entry.nativeRoute?.associationId === surface.nativeRoute?.associationId,
        ));
    const id = previous?.[0] ?? "surface-" + randomId();
    const node = this.model.getNodeById(id);
    if (node instanceof TabNode) {
      if (previous?.[1].restoredNative && previous[1].entity !== surface.entity)
        this.surfaces.set(id, { ...previous[1], entity: surface.entity, nativeRoute: surface.nativeRoute });
      if (surface.kind === "browser") {
        this.surfaces.set(id, surface);
        this.model.doAction(
          Actions.updateNodeAttributes(id, {
            enableDrag: !surface.native,
            enablePopout: this.nativeWindows && !surface.native,
          }),
        );
      }
      if (surface.native && node.getLayoutId() !== Model.MAIN_LAYOUT_ID) {
        const target = this.model.getActiveTabset() ?? this.model.getRootRow();
        if (target) this.model.doAction(Actions.moveNode(id, target.getId(), DockLocation.CENTER, -1, true));
      }
      if (surface.kind !== "native-conversation" && node.getName() !== surface.title && surface.entity)
        this.model.doAction(Actions.renameTab(id, surface.title));
      this.model.doAction(Actions.selectTab(id));
      if (node.getLayoutId() !== Model.MAIN_LAYOUT_ID) window.cwbDockWindows?.focus(node.getLayoutId());
      return;
    }
    const currentTabset = this.model.getActiveTabset();
    const isAutomaticGroup = (group: NonNullable<typeof currentTabset>) =>
      group.getTabNodes().length > 0 && group.getTabNodes().every((item) => this.panels.get(item.getId())?.automatic);
    const active =
      currentTabset && !isAutomaticGroup(currentTabset)
        ? currentTabset
        : dockGroups(this.model).find((group) => !isAutomaticGroup(group));
    const target = active ?? this.model.getRootRow();
    if (!target) return;
    const selected = active?.getSelectedNode();
    const current = selected ? this.surfaces.get(selected.getId()) : undefined;
    this.surfaces.set(id, surface);
    this.model.doAction(
      Actions.addTab(
        {
          id,
          name: surface.title,
          component: "surface",
          ...(surface.native || restrictedSurface(surface.kind) ? { enableDrag: false, enablePopout: false } : {}),
        },
        target.getId(),
        DockLocation.CENTER,
        -1,
        true,
      ),
    );
    if (selected && current?.kind === "groups" && !current.entity && surface.kind === "groups" && surface.entity) {
      this.surfaces.delete(selected.getId());
      this.model.doAction(Actions.deleteTab(selected.getId()));
    }
  }
  updateAutomaticWorkspace(conversationId: string | undefined, title?: string) {
    let changed = false;
    const parked = new Map<string, AutomaticWorkspace>();
    const remove: string[] = [];
    for (const panel of this.panels.values()) {
      if (!panel.automatic || panel.conversationId === conversationId || !isWorkspaceTool(panel.kind)) continue;
      const node = this.model.getNodeById(panel.id);
      if (!(node instanceof TabNode) || node.getLayoutId() !== Model.MAIN_LAYOUT_ID) continue;
      const group = node.getParent();
      const prior = parked.get(panel.conversationId) ?? { tools: [] };
      prior.tools.push(panel.kind);
      if (group instanceof TabSetNode && group.getSelectedNode() === node) {
        prior.selected = panel.kind;
        const chat = this.model.getNodeById(this.panelId(panel.conversationId, "conversation"))?.getParent();
        if (chat instanceof TabSetNode && chat.getParent() === group.getParent())
          prior.width = group.getWeight() / (chat.getWeight() + group.getWeight());
      }
      const row = group?.getParent();
      if (group instanceof TabSetNode && row?.getOrientation() === Orientation.VERT && !prior.vertical) {
        const siblings = row.getChildren();
        const index = siblings.indexOf(group);
        for (const sibling of [siblings[index + 1], siblings[index - 1]]) {
          if (!(sibling instanceof TabSetNode)) continue;
          const other = sibling
            .getTabNodes()
            .map((tab) => this.panels.get(tab.getId()))
            .find(
              (candidate) =>
                candidate?.conversationId === panel.conversationId &&
                !candidate.automatic &&
                isWorkspaceTool(candidate.kind),
            );
          if (!other || !isWorkspaceTool(other.kind)) continue;
          prior.vertical = {
            beside: other.kind,
            direction: siblings.indexOf(sibling) > index ? "above" : "below",
            share: group.getWeight() / (group.getWeight() + sibling.getWeight()),
          };
          break;
        }
      }
      parked.set(panel.conversationId, prior);
      remove.push(panel.id);
    }
    for (const [id, workspace] of parked) this.parkedTools.set(id, workspace);
    for (const id of remove) {
      this.model.doAction(Actions.deleteTab(id));
      this.panels.delete(id);
      changed = true;
    }
    if (!conversationId) return changed;
    const previous = this.parkedTools.get(conversationId);
    const chat = this.model.getNodeById(this.panelId(conversationId, "conversation"));
    if (!previous || !(chat instanceof TabNode) || chat.getLayoutId() !== Model.MAIN_LAYOUT_ID) return changed;
    this.parkedTools.delete(conversationId);
    const sibling = previous.vertical
      ? this.model.getNodeById(this.panelId(conversationId, previous.vertical.beside))?.getParent()
      : undefined;
    const placement =
      previous.vertical && sibling instanceof TabSetNode && sibling.getLayoutId() === Model.MAIN_LAYOUT_ID
        ? {
            sibling,
            direction: previous.vertical.direction === "above" ? DockLocation.TOP : DockLocation.BOTTOM,
            share: previous.vertical.share,
          }
        : undefined;
    previous.tools.forEach((kind, index) =>
      this.open(conversationId, kind, title, undefined, index === 0 ? placement : undefined),
    );
    if (previous.selected) this.model.doAction(Actions.selectTab(this.panelId(conversationId, previous.selected)));
    if (previous.width) {
      const group = this.model.getNodeById(this.panelId(conversationId, previous.tools[0]!))?.getParent();
      const chatGroup = chat.getParent();
      if (
        group instanceof TabSetNode &&
        chatGroup instanceof TabSetNode &&
        group.getParent() === chatGroup.getParent()
      ) {
        const weight = group.getWeight() + chatGroup.getWeight();
        this.model.doAction(Actions.updateNodeAttributes(group.getId(), { weight: weight * previous.width }));
        this.model.doAction(Actions.updateNodeAttributes(chatGroup.getId(), { weight: weight * (1 - previous.width) }));
      }
    }
    this.model.doAction(Actions.selectTab(chat.getId()));
    return true;
  }
  open(
    conversationId: string,
    kind: DockPanelKind,
    title?: string,
    filePath?: string,
    placement?: { sibling: TabSetNode; direction: DockLocation; share: number },
  ) {
    if (!this.model.getRootRow()?.getChildren().length && !this.nativeWindows) {
      // A fully closed workspace has no library tabset; restore only an empty
      // presentation slot before the explicit open, never any closed tab.
      const empty = new ConversationDockModel();
      this.model = empty.model;
      this.configure();
    }
    const id = this.panelId(conversationId, kind, filePath);
    const existing = this.model.getNodeById(id);
    if (existing instanceof TabNode) {
      this.model.doAction(Actions.selectTab(id));
      if (existing.getLayoutId() !== Model.MAIN_LAYOUT_ID) window.cwbDockWindows?.focus(existing.getLayoutId());
      return;
    }
    const automatic = kind !== "conversation" && kind !== "file";
    this.panels.set(id, { id, conversationId, kind, filePath, ...(automatic ? { automatic } : {}) });
    const conversation = this.model.getNodeById(this.panelId(conversationId, "conversation"));
    const workspaceLayout = kind === "conversation" ? undefined : conversation?.getLayoutId();
    const workspace = workspaceLayout
      ? dockGroups(this.model, workspaceLayout).find((group) => {
          const existing = group.getTabNodes().map((node) => this.panels.get(node.getId()));
          return (
            existing.some((panel) => panel?.automatic || panel?.kind === "file") &&
            existing.every((panel) => panel && panel.kind !== "conversation" && panel.conversationId === conversationId)
          );
        })
      : undefined;
    const anchor = workspaceLayout ? conversation?.getParent() : undefined;
    const active = this.model.getActiveTabset();
    const browsingTools =
      active?.getTabNodes().some((node) => this.panels.get(node.getId())?.kind === "conversation") === false;
    const chatGroup =
      kind === "conversation" && browsingTools
        ? dockGroups(this.model).find((group) =>
            group.getTabNodes().some((node) => this.panels.get(node.getId())?.kind === "conversation"),
          )
        : undefined;
    const group = placement?.sibling ?? workspace ?? anchor ?? chatGroup ?? active ?? this.model.getFirstTabSet();
    const location = placement?.direction ?? (anchor && !workspace ? DockLocation.RIGHT : DockLocation.CENTER);
    const opened = this.model.doAction(
      Actions.addTab(
        {
          id,
          name:
            kind === "file"
              ? filePath!.split("/").at(-1)
              : kind === "conversation"
                ? title || "会话"
                : `${labels[kind]} · ${title || "会话"}`,
          component: kind,
        },
        group?.getId() ?? this.model.getRootRow()!.getId(),
        location,
        -1,
        true,
      ),
    );
    if (placement && opened instanceof TabNode) {
      const current = opened.getParent();
      if (current instanceof TabSetNode && current.getParent() === placement.sibling.getParent()) {
        const weight = current.getWeight() + placement.sibling.getWeight();
        this.model.doAction(Actions.updateNodeAttributes(current.getId(), { weight: weight * placement.share }));
        this.model.doAction(
          Actions.updateNodeAttributes(placement.sibling.getId(), { weight: weight * (1 - placement.share) }),
        );
      }
    }
    if (location === DockLocation.RIGHT && opened instanceof TabNode && anchor) {
      const toolGroup = opened.getParent();
      const row = toolGroup?.getParent();
      if (row && toolGroup instanceof TabSetNode && anchor instanceof TabSetNode && anchor.getParent() === row) {
        const weight = anchor.getWeight() + toolGroup.getWeight();
        this.model.doAction(Actions.updateNodeAttributes(anchor.getId(), { weight: weight * 0.68 }));
        this.model.doAction(Actions.updateNodeAttributes(toolGroup.getId(), { weight: weight * 0.32 }));
      }
    }
  }
}
const sessions = new WeakMap<object, Map<string, ConversationDockModel>>();
export function conversationDock(owner: object, sourceKey: string) {
  let sources = sessions.get(owner);
  if (!sources) sessions.set(owner, (sources = new Map()));
  let dock = sources.get(sourceKey);
  if (!dock) sources.set(sourceKey, (dock = new ConversationDockModel()));
  return dock;
}
