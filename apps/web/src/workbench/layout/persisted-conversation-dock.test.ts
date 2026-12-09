import { afterEach, expect, it } from "vitest";
import { Actions, DockLocation, Model, TabNode } from "flexlayout-react";
import { ConversationDockModel } from "./conversation-dock";
import { dockGroups } from "./dock-model";
import { restoreConversationDock, saveConversationDock } from "./persisted-conversation-dock";

afterEach(() => localStorage.clear());
const conversations = [
  { id: "a", agentId: "agent", cwd: "/work/a", title: "A" },
  { id: "b", agentId: "agent", cwd: "/work/b", title: "B" },
];

it("restores only formal panel identities and per-window splits on the same source", () => {
  const source = new ConversationDockModel();
  source.open("a", "conversation", "A");
  source.open("b", "git", "B");
  source.open("b", "file", "B", "nested/path.md");
  source.model.doAction(
    Actions.moveNode(source.panelId("b", "git"), dockGroups(source.model)[0]!.getId(), DockLocation.RIGHT, -1, true),
  );
  const popout = source.model.doAction(
    Actions.createPopout(
      {
        type: "row",
        children: [{ type: "tabset", id: "test-popout" }],
      },
      { x: 22, y: 33, width: 640, height: 480 },
      "window",
    ),
  ) as string;
  const node = source.panelId("b", "file", "nested/path.md");
  source.model.doAction(
    Actions.moveNode(node, source.model.getRootRow(popout)!.getId(), DockLocation.CENTER, -1, true),
  );

  saveConversationDock("owned", source, conversations);
  const restored = new ConversationDockModel();
  restoreConversationDock("owned", restored, conversations);
  expect(dockGroups(restored.model)).toHaveLength(2);
  const restoredFile = restored.model.getNodeById(restored.panelId("b", "file", "nested/path.md"));
  expect(restoredFile).toBeInstanceOf(TabNode);
  expect(restoredFile!.getLayoutId()).not.toBe(Model.MAIN_LAYOUT_ID);
  expect(restored.model.toJson().subLayouts?.[restoredFile!.getLayoutId()]?.rect).toMatchObject({
    width: 640,
    height: 480,
  });
  const other = new ConversationDockModel();
  expect(restoreConversationDock("other", other, conversations)).toBeUndefined();
  expect(other.panels.size).toBe(0);
  const replacement = new ConversationDockModel();
  restoreConversationDock(
    "owned",
    replacement,
    conversations.map((chat) => ({ ...chat, agentId: "replacement" })),
  );
  expect(replacement.panels.size).toBe(0);
});

it("rejects unknown chats, state bodies and traversal from the presentation restore store", () => {
  localStorage.setItem(
    "cwb-formal-dock-v1:owned",
    JSON.stringify([
      {
        groups: [
          {
            weight: 50,
            selected: 0,
            panels: [
              { kind: "file", conversationId: "a", agentId: "agent", filePath: "../outside" },
              { kind: "conversation", conversationId: "missing" },
              { kind: "draft", conversationId: "a", body: "private" },
            ],
          },
        ],
      },
    ]),
  );
  expect(restoreConversationDock("owned", new ConversationDockModel(), conversations)).toBeUndefined();
});
