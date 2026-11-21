import { expect, it } from "vitest";
import { Actions, DockLocation, TabNode } from "flexlayout-react";
import { allowWorkspaceDockAction, createWorkspaceDockModel, dockGroups, snapshotWorkspaceDock } from "./dock-model";
import type { SafeDockLayout } from "./safe-layout";
const initial = (): SafeDockLayout => ({
  version: 1,
  groups: [
    {
      id: "left",
      weight: 100,
      selected: "files",
      panels: [
        { id: "files", kind: "files", target: { deviceId: "primary", conversationId: "a" } },
        { id: "history", kind: "history", target: { deviceId: "primary", conversationId: "a" } },
        { id: "activity", kind: "activity", target: { deviceId: "primary", conversationId: "a" } },
      ],
    },
  ],
});
it("lets the library split and move tabs while limiting layout to two horizontal groups", () => {
  const { model, panels } = createWorkspaceDockModel(initial());
  const split = Actions.moveNode("history", "left", DockLocation.RIGHT, -1);
  expect(allowWorkspaceDockAction(model, split)).toBe(true);
  model.doAction(split);
  expect(dockGroups(model)).toHaveLength(2);
  expect(allowWorkspaceDockAction(model, Actions.moveNode("activity", "left", DockLocation.LEFT, -1))).toBe(false);
  expect(allowWorkspaceDockAction(model, Actions.moveNode("activity", "left", DockLocation.BOTTOM, -1))).toBe(false);
  const right = dockGroups(model)[1]!.getId();
  const move = Actions.moveNode("files", right, DockLocation.CENTER, -1);
  expect(allowWorkspaceDockAction(model, move)).toBe(true);
  model.doAction(move);
  expect(
    snapshotWorkspaceDock(model, panels)
      .groups.find((g) => g.id === "right")
      ?.panels.map((p) => p.id),
  ).toEqual(["history", "files"]);
});
it("restores only registered panel identities and closes UI without inventing business actions", () => {
  const original = initial(),
    { model, panels } = createWorkspaceDockModel(original);
  expect(allowWorkspaceDockAction(model, Actions.deleteTab("files"))).toBe(true);
  model.doAction(Actions.deleteTab("files"));
  expect(snapshotWorkspaceDock(model, panels).groups[0]!.panels.map((p) => p.id)).toEqual(["history", "activity"]);
  expect(allowWorkspaceDockAction(model, Actions.updateModelAttributes({ tabEnablePopout: true }))).toBe(false);
  expect(allowWorkspaceDockAction(model, Actions.moveNode("missing", "left", DockLocation.CENTER, -1))).toBe(false);
  const restored = createWorkspaceDockModel(original, model);
  expect(snapshotWorkspaceDock(restored.model, restored.panels)).toEqual(original);
  const tab = restored.model.getNodeById("files");
  expect(tab).toBeInstanceOf(TabNode);
  expect((tab as TabNode).getConfig()).toBeUndefined();
});

it("keeps the final tab close as an explicit empty workspace that can be reopened", () => {
  const { model, panels } = createWorkspaceDockModel(initial());
  for (const id of ["files", "history", "activity"]) model.doAction(Actions.deleteTab(id));
  const empty = snapshotWorkspaceDock(model, panels);
  expect(empty.groups).toHaveLength(1);
  expect(empty.groups[0]!.panels).toEqual([]);
  expect(empty.groups[0]!.selected).toBeNull();
  expect(snapshotWorkspaceDock(createWorkspaceDockModel(empty).model, new Map())).toEqual(empty);
});
