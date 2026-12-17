import { Actions, DockLocation, Model, TabNode, TabSetNode, type Action } from "flexlayout-react";
import { decodeSafeDockLayout, type SafeDockLayout } from "./safe-layout";
import type { WorkspacePanelIdentity } from "./panel-identity";
const labels = { files: "文件", git: "Git", history: "历史", activity: "活动" };
export function dockGroups(model: Model, layoutId = Model.MAIN_LAYOUT_ID): TabSetNode[] {
  const groups: TabSetNode[] = [];
  model.visitLayoutNodes(layoutId, (node) => {
    if (node instanceof TabSetNode) groups.push(node);
  });
  return groups;
}
/** IDs are looked up in this private registry, never taken from a persisted model.config. */
export function createWorkspaceDockModel(input: SafeDockLayout, previous?: Model) {
  const layout = decodeSafeDockLayout(input);
  const panels = new Map(layout.groups.flatMap((group) => group.panels.map((panel) => [panel.id, panel])));
  const model = Model.fromJson(
    {
      global: {
        tabEnablePopout: false,
        tabEnableFloat: false,
        tabEnablePopoutIcon: false,
        tabEnableFloatIcon: false,
        tabEnableRename: false,
        tabEnablePin: false,
        // Mount an unopened pane only when selected; FlexLayout retains rendered pane state.
        tabEnableRenderOnDemand: true,
        tabSetEnableMaximize: false,
        tabSetEnableDrag: false,
      },
      borders: [],
      layout: {
        type: "row",
        id: "workspace-root",
        children: layout.groups.map((group) => ({
          type: "tabset",
          id: group.id,
          weight: group.weight,
          selected: group.panels.findIndex((panel) => panel.id === group.selected),
          children: group.panels.map((panel) => ({
            type: "tab",
            id: panel.id,
            name: labels[panel.kind],
            component: panel.kind,
          })),
        })),
      },
    },
    previous,
  );
  model.setOnAllowDrop((_drag, drop) =>
    drop.location === DockLocation.CENTER
      ? true
      : dockGroups(model).length < 2 && (drop.location === DockLocation.LEFT || drop.location === DockLocation.RIGHT),
  );
  return { model, panels };
}
export function allowWorkspaceDockAction(
  model: Model,
  action: Action,
  split: "horizontal" | "four-way" = "horizontal",
): boolean {
  if (action.type === Actions.MOVE_NODE) {
    const { fromNode, toNode, location } = action.data;
    const target = model.getNodeById(toNode);
    if (!(model.getNodeById(fromNode) instanceof TabNode) || !target) return false;
    if (location === "center") return true;
    return split === "four-way"
      ? dockGroups(model, target.getLayoutId()).length < 64 && ["top", "bottom", "left", "right"].includes(location)
      : dockGroups(model, target.getLayoutId()).length < 2 && (location === "left" || location === "right");
  }
  return [Actions.SELECT_TAB, Actions.DELETE_TAB, Actions.SET_ACTIVE_TABSET, Actions.ADJUST_WEIGHTS].includes(
    action.type,
  );
}
export function snapshotWorkspaceDock(
  model: Model,
  panels: ReadonlyMap<string, WorkspacePanelIdentity>,
): SafeDockLayout {
  const groups = dockGroups(model);
  if (!groups.length) return { version: 1, groups: [{ id: "left", weight: 100, selected: null, panels: [] }] };
  return decodeSafeDockLayout({
    version: 1,
    groups: groups.map((group, index) => ({
      // Library-generated group IDs are ephemeral; persist only positional presentation slots.
      id: index === 0 ? "left" : "right",
      weight: group.getWeight(),
      selected: group.getSelectedNode()?.getId() ?? null,
      panels: group.getChildren().map((node) => {
        const panel = panels.get(node.getId());
        if (!panel) throw Error("工作区标签身份已失效。");
        return panel;
      }),
    })),
  });
}
