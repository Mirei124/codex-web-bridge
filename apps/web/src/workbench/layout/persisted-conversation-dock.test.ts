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

it("restores three panes with the same horizontal and vertical nesting", () => {
  const source = new ConversationDockModel();
  source.open("a", "conversation", "A");
  source.open("b", "conversation", "B");
  source.open("b", "git", "B");
  const first = dockGroups(source.model)[0]!;
  const secondId = source.panelId("b", "conversation");
  const thirdId = source.panelId("b", "git");
  const right = Actions.moveNode(secondId, first.getId(), DockLocation.RIGHT, -1, true);
  expect(source.allow(right)).toBe(true);
  source.model.doAction(right);
  const second = source.model.getNodeById(secondId)!.getParent()!;
  const down = Actions.moveNode(thirdId, second.getId(), DockLocation.BOTTOM, -1, true);
  expect(source.allow(down)).toBe(true);
  source.model.doAction(down);
  saveConversationDock("owned", source, conversations);

  const restored = new ConversationDockModel();
  restoreConversationDock("owned", restored, conversations);
  expect(dockGroups(restored.model)).toHaveLength(3);
  const [left, stack] = restored.model.toJson().layout.children!;
  expect(left?.type).toBe("tabset");
  expect(stack?.type).toBe("row");
  expect(stack?.children).toHaveLength(2);
});

it("restores selected authenticated presentation targets alongside existing conversation tabs", () => {
  const source = new ConversationDockModel();
  source.open("a", "conversation", "A");
  source.showSurface({ kind: "groups", entity: "example-group", title: "示例群" });
  source.showSurface({ kind: "knowledge", entity: "发布/本周 计划.md", title: "示例文档" });
  saveConversationDock("owned", source, conversations);

  const restored = new ConversationDockModel();
  expect(restoreConversationDock("owned", restored, conversations)).toMatchObject({
    kind: "knowledge",
    entity: "发布/本周 计划.md",
  });
  expect(restored.panels.size).toBe(1);
  expect([...restored.surfaces.values()]).toEqual([
    { kind: "groups", entity: "example-group", title: "群聊" },
    { kind: "knowledge", entity: "发布/本周 计划.md", title: "知识库" },
  ]);
});

it("parks automatic tools without leaving an empty split and restores their width while retaining manual splits", () => {
  const dock = new ConversationDockModel();
  dock.open("a", "conversation", "A");
  dock.open("a", "files", "A");
  dock.open("a", "git", "A");
  dock.open("a", "history", "A");
  const files = dock.panelId("a", "files");
  const git = dock.panelId("a", "git");
  const history = dock.panelId("a", "history");
  const tools = dock.model.getNodeById(files)!.getParent()!;
  dock.model.doAction(Actions.updateNodeAttributes(tools.getId(), { weight: 41 }));
  dock.model.doAction(Actions.moveNode(history, tools.getId(), DockLocation.BOTTOM, -1, true));
  dock.panels.get(history)!.automatic = false;
  dock.model.doAction(Actions.selectTab(git));
  dock.open("b", "conversation", "B");
  expect(dock.updateAutomaticWorkspace("b", "B")).toBe(true);
  expect(dock.model.getNodeById(files)).toBeUndefined();
  expect(dock.model.getNodeById(git)).toBeUndefined();
  expect(dock.model.getNodeById(history)).toBeInstanceOf(TabNode);
  expect(dockGroups(dock.model)).toHaveLength(2);
  expect(dock.parkedTools.get("a")?.tools).toEqual(["files", "git"]);
  saveConversationDock("parked-tools", dock, conversations);

  const restored = new ConversationDockModel();
  restoreConversationDock("parked-tools", restored, conversations);
  expect(restored.model.getNodeById(restored.panelId("a", "history"))).toBeInstanceOf(TabNode);
  expect(restored.model.getNodeById(restored.panelId("a", "files"))).toBeUndefined();
  expect(restored.parkedTools.get("a")?.selected).toBe("git");
  restored.open("a", "conversation", "A");
  expect(restored.updateAutomaticWorkspace("a", "A")).toBe(true);
  expect(dockGroups(restored.model)).toHaveLength(3);
  expect(restored.model.getNodeById(restored.panelId("a", "git"))).toBeInstanceOf(TabNode);
  const restoredGit = restored.model.getNodeById(restored.panelId("a", "git"))!.getParent()!;
  const restoredHistory = restored.model.getNodeById(restored.panelId("a", "history"))!.getParent()!;
  expect(restoredGit.getParent()?.getId()).toBe(restoredHistory.getParent()?.getId());
  expect(
    restoredGit
      .getParent()
      ?.getChildren()
      .map((node) => node.getId()),
  ).toEqual([restoredGit.getId(), restoredHistory.getId()]);
  expect(restored.parkedTools.has("a")).toBe(false);
  const scoped = new ConversationDockModel();
  restoreConversationDock(
    "parked-tools",
    scoped,
    conversations.map((value) => ({ ...value, agentId: "other" })),
  );
  expect(scoped.parkedTools.size).toBe(0);
});

it("restores the automatic workspace split proportion from the persisted conversation layout", () => {
  const dock = new ConversationDockModel();
  dock.open("a", "conversation", "A");
  dock.open("a", "files", "A");
  const [chat, files] = dockGroups(dock.model);
  dock.model.doAction(Actions.updateNodeAttributes(chat!.getId(), { weight: 55 }));
  dock.model.doAction(Actions.updateNodeAttributes(files!.getId(), { weight: 45 }));
  dock.open("b", "conversation", "B");
  dock.updateAutomaticWorkspace("b", "B");
  expect(dockGroups(dock.model)).toHaveLength(1);
  saveConversationDock("tool-width", dock, conversations);

  const restored = new ConversationDockModel();
  restoreConversationDock("tool-width", restored, conversations);
  restored.open("a", "conversation", "A");
  restored.updateAutomaticWorkspace("a", "A");
  const [restoredChat, restoredFiles] = dockGroups(restored.model);
  expect(restoredFiles!.getWeight() / (restoredChat!.getWeight() + restoredFiles!.getWeight())).toBeCloseTo(0.45);
});

it("keeps the selected ordinary tab when an intervening native tab is omitted from persistence", () => {
  const dock = new ConversationDockModel();
  dock.open("a", "conversation", "A");
  dock.showSurface({ kind: "native-conversation", entity: "native-private-id", title: "native-private-title" });
  dock.open("b", "conversation", "B");
  saveConversationDock("mixed", dock, conversations);
  const saved = JSON.stringify(Object.values(localStorage));
  expect(saved).not.toContain("native-private");

  const restored = new ConversationDockModel();
  expect(restoreConversationDock("mixed", restored, conversations)).toMatchObject({
    kind: "conversation",
    conversationId: "b",
  });
  expect(restored.surfaces.size).toBe(0);
});

it("restores an identity-only native tab in its saved position without persisting its display data", () => {
  const dock = new ConversationDockModel();
  const nativeRoute = {
    kind: "native-conversation" as const,
    nativeDeviceId: "00000000-0000-4000-8000-000000000001",
    associationId: "00000000-0000-4000-8000-000000000002",
    hostId: "00000000-0000-4000-8000-000000000004",
    remoteInstanceId: "00000000-0000-4000-8000-000000000003",
    projectId: "private-project",
  };
  dock.open("a", "conversation", "A");
  dock.showSurface({ kind: "native-conversation", entity: "derived-private-key", nativeRoute, title: "private-title" });
  saveConversationDock("native-layout", dock, conversations);
  const raw = localStorage.getItem("cwb-formal-dock-v1:native-layout")!;
  expect(raw).not.toMatch(/private-|firstPrompt|cwd|draft|permission/);
  expect(JSON.parse(raw)[0].groups[0].panels).toEqual([
    expect.objectContaining({ conversationId: "a" }),
    {
      surface: "native-conversation",
      native: {
        nativeDeviceId: nativeRoute.nativeDeviceId,
        associationId: nativeRoute.associationId,
        hostId: nativeRoute.hostId,
        remoteInstanceId: nativeRoute.remoteInstanceId,
      },
    },
  ]);
  const restored = new ConversationDockModel();
  const selected = restoreConversationDock("native-layout", restored, conversations);
  expect(selected).toMatchObject({
    kind: "native-conversation",
    title: "原生会话",
    restoredNative: true,
  });
  expect(selected && "nativeRoute" in selected && selected.nativeRoute).not.toHaveProperty("projectId");
  const [group] = dockGroups(restored.model);
  expect(group?.getTabNodes().map((tab) => tab.getName())).toEqual(["A", "原生会话"]);
  expect(group?.getSelectedNode()?.getName()).toBe("原生会话");
  restored.showSurface({
    kind: "native-conversation",
    entity: "verified-current-key",
    nativeRoute: { ...nativeRoute, remoteInstanceId: "00000000-0000-4000-8000-000000000005" },
    title: "已核对会话",
  });
  expect(group?.getTabNodes()).toHaveLength(2);
  const native = group!.getSelectedNode()!;
  expect(restored.surfaces.get(native.getId())?.entity).toBe("verified-current-key");
  restored.model.doAction(Actions.deleteTab(native.getId()));
  saveConversationDock("native-layout", restored, conversations);
  const reopened = new ConversationDockModel();
  restoreConversationDock("native-layout", reopened, conversations);
  expect(reopened.surfaces.size).toBe(0);
});

it("discards malformed native layout identities and private fields", () => {
  const ids = {
    associationId: "00000000-0000-4000-8000-000000000001",
    nativeDeviceId: "00000000-0000-4000-8000-000000000002",
  };
  const hostId = "00000000-0000-4000-8000-000000000003";
  const remoteInstanceId = "00000000-0000-4000-8000-000000000004";
  const panels = [
    { ...ids, hostId: "not-a-host-id", remoteInstanceId },
    { ...ids, hostId },
    { ...ids, remoteInstanceId },
    { ...ids, hostId, remoteInstanceId, cwd: "/private" },
  ].map((native) => ({ surface: "native-conversation", native }));
  localStorage.setItem(
    "cwb-formal-dock-v1:malformed",
    JSON.stringify([{ groups: [{ weight: 50, selected: 0, panels }] }]),
  );
  const dock = new ConversationDockModel();
  expect(restoreConversationDock("malformed", dock, conversations)).toBeUndefined();
  expect(dock.surfaces.size).toBe(0);
});
