import { randomId } from "../random-id";
import { Actions, DockLocation, Model, TabNode, type Action } from "flexlayout-react";
import { dockGroups, allowWorkspaceDockAction } from "./dock-model";
import type { WorkspacePanelKind } from "./panel-identity";
export type DockPanelKind = "conversation" | "file" | WorkspacePanelKind;
export type OpenDockPanel = (kind: Exclude<DockPanelKind, "file">, filePath?: string) => void;
export interface DockPanel {
  id: string;
  conversationId: string;
  kind: DockPanelKind;
  filePath?: string;
}
const labels = { conversation: "会话", files: "文件", git: "Git", history: "历史", activity: "活动" };
/** Bridge-instance-owned tabs. Relative file paths stay in the private registry. */
export class ConversationDockModel {
  readonly panels = new Map<string, DockPanel>();
  private ids = new Map<string, string>();
  panelId(conversationId: string, kind: DockPanelKind, filePath?: string) {
    const key = JSON.stringify([kind, conversationId, filePath]);
    let id = this.ids.get(key);
    if (!id) this.ids.set(key, (id = randomId()));
    return id;
  }
  model = Model.fromJson({
    global: {
      tabEnablePopout: false,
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
  private configure() {
    this.model.setOnAllowDrop(
      (_drag, drop) =>
        drop.location === DockLocation.CENTER ||
        (dockGroups(this.model).length < 2 &&
          (drop.location === DockLocation.LEFT || drop.location === DockLocation.RIGHT)),
    );
  }
  allow(action: Action) {
    return allowWorkspaceDockAction(this.model, action);
  }
  open(conversationId: string, kind: DockPanelKind, title?: string, filePath?: string) {
    if (!dockGroups(this.model).length) {
      // A fully closed workspace has no library tabset; restore only an empty
      // presentation slot before the explicit open, never any closed tab.
      const empty = new ConversationDockModel();
      this.model = empty.model;
      this.configure();
    }
    const id = this.panelId(conversationId, kind, filePath);
    if (this.model.getNodeById(id) instanceof TabNode) {
      this.model.doAction(Actions.selectTab(id));
      return;
    }
    this.panels.set(id, { id, conversationId, kind, filePath });
    const group = this.model.getActiveTabset() ?? dockGroups(this.model)[0];
    this.model.doAction(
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
        group?.getId() ?? "primary-left",
        DockLocation.CENTER,
        -1,
        true,
      ),
    );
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
