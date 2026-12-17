import { describe, expect, it } from "vitest";
import { Actions, DockLocation, TabNode } from "flexlayout-react";
import { PrimaryDock, primaryDock } from "./primary-dock";
import { dockGroups } from "./dock-model";
describe("primary unified dock", () => {
  it("uses explicit conversation targets and retains three split groups", () => {
    const dock = new PrimaryDock();
    dock.open("a", "conversation", "Alpha");
    dock.open("b", "conversation", "Beta");
    dock.open("a", "files", "Alpha");
    const [a, b, file] = [...dock.panels.values()];
    dock.model.doAction(Actions.moveNode(b!.id, dockGroups(dock.model)[0]!.getId(), DockLocation.RIGHT, -1));
    expect(dockGroups(dock.model)).toHaveLength(3);
    expect(dock.allow(Actions.moveNode(file!.id, dockGroups(dock.model)[1]!.getId(), DockLocation.BOTTOM, -1))).toBe(
      true,
    );
    expect(dock.panels.get(a!.id)?.conversationId).toBe("a");
    expect(dock.panels.get(b!.id)?.conversationId).toBe("b");
    const right = dock.model.getNodeById(b!.id)!.getParent()!.getId();
    for (const panel of [a!, file!]) dock.model.doAction(Actions.moveNode(panel.id, right, DockLocation.CENTER, -1));
    expect(dockGroups(dock.model)).toHaveLength(1);
    dock.model.doAction(Actions.moveNode(file!.id, right, DockLocation.LEFT, -1));
    expect(dockGroups(dock.model)).toHaveLength(2);
  });
  it("close all is an empty workspace and explicit open recreates only the requested tab", () => {
    const dock = new PrimaryDock();
    dock.open("a", "conversation");
    dock.open("a", "files");
    for (const panel of dock.panels.values()) dock.model.doAction(Actions.deleteTab(panel.id));
    const tabs: string[] = [];
    dock.model.visitNodes((node) => {
      if (node instanceof TabNode) tabs.push(node.getId());
    });
    expect(tabs).toEqual([]);
    dock.open("a", "conversation");
    expect(dock.model.getNodeById(dock.panelId("a", "conversation"))).toBeInstanceOf(TabNode);
    expect(dock.model.getNodeById(dock.panelId("a", "files"))).toBeUndefined();
  });
  it("isolates same IDs by bridge and primary instance without clearing other instance layouts", () => {
    const bridge = {};
    const a = primaryDock(bridge, "A");
    a.open("same", "conversation");
    const b = primaryDock(bridge, "B");
    expect(b.panels.size).toBe(0);
    expect(primaryDock(bridge, "A")).toBe(a);
    expect(primaryDock({}, "A")).not.toBe(a);
  });
});
