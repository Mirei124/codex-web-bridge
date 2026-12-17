import { randomId } from "../random-id";
import { Actions, DockLocation, Model, TabNode, type Action, type IJsonModel } from "flexlayout-react";
import { dockGroups, allowWorkspaceDockAction } from "./dock-model";
import type { WorkspacePanelKind } from "./panel-identity";
export type DockPanelKind = "conversation" | "file" | WorkspacePanelKind;
export type OpenDockPanel = (kind: Exclude<DockPanelKind, "file">, filePath?: string) => void;
export interface DockPanel {
  id: string;
  conversationId: string;
  kind: DockPanelKind;
  filePath?: string;
  automatic?: boolean;
}
export type WorkbenchSurface = {
  kind: "groups" | "knowledge" | "browser" | "project";
  entity?: string;
  title: string;
};
const labels = { conversation: "会话", files: "文件", git: "Git", history: "历史", activity: "活动" };
/** Bridge-instance-owned tabs. Relative file paths stay in the private registry. */
export class ConversationDockModel {
  readonly identity = randomId();
  readonly nativeWindows = Boolean(globalThis.window?.cwbDockWindows);
  readonly panels = new Map<string, DockPanel>();
  readonly surfaces = new Map<string, WorkbenchSurface>();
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
    const previous = [...this.surfaces.entries()].find(
      ([, entry]) => entry.kind === surface.kind && entry.entity === surface.entity,
    );
    const id = previous?.[0] ?? "surface-" + randomId();
    const node = this.model.getNodeById(id);
    if (node instanceof TabNode) {
      if (node.getName() !== surface.title && surface.entity) this.model.doAction(Actions.renameTab(id, surface.title));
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
      Actions.addTab({ id, name: surface.title, component: "surface" }, target.getId(), DockLocation.CENTER, -1, true),
    );
    if (selected && current?.kind === "groups" && !current.entity && surface.kind === "groups" && surface.entity) {
      this.surfaces.delete(selected.getId());
      this.model.doAction(Actions.deleteTab(selected.getId()));
    }
  }
  open(conversationId: string, kind: DockPanelKind, title?: string, filePath?: string) {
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
    const automatic = kind === "files" || kind === "git" || kind === "history";
    this.panels.set(id, { id, conversationId, kind, filePath, ...(automatic ? { automatic } : {}) });
    const conversation = this.model.getNodeById(this.panelId(conversationId, "conversation"));
    const workspaceLayout = kind === "conversation" ? undefined : conversation?.getLayoutId();
    const workspace = workspaceLayout
      ? dockGroups(this.model, workspaceLayout).find((group) => {
          const existing = group.getTabNodes().map((node) => this.panels.get(node.getId()));
          return (
            existing.length > 0 &&
            existing.every((panel) =>
              kind === "activity"
                ? panel?.kind === "activity" && panel.conversationId === conversationId
                : panel &&
                  panel.kind !== "conversation" &&
                  panel.kind !== "activity" &&
                  panel.conversationId === conversationId,
            )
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
    const group = workspace ?? anchor ?? chatGroup ?? active ?? this.model.getFirstTabSet();
    const location = anchor && !workspace ? DockLocation.RIGHT : DockLocation.CENTER;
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
    if (location === DockLocation.RIGHT && opened instanceof TabNode && anchor) {
      const toolGroup = opened.getParent();
      const row = toolGroup?.getParent();
      if (row && toolGroup && anchor.getParent() === row) {
        this.model.doAction(Actions.updateNodeAttributes(anchor.getId(), { weight: 68 }));
        this.model.doAction(Actions.updateNodeAttributes(toolGroup.getId(), { weight: 32 }));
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
