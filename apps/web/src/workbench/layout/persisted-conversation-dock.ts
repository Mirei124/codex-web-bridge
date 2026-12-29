import {
  Model,
  RowNode,
  TabNode,
  TabSetNode,
  type Node,
  type IJsonModel,
  type IJsonRect,
  type IJsonRowNode,
} from "flexlayout-react";
import { isKnowledgeDocumentId, nativeHistoryId, type Conversation } from "@cwb/runtime-core";
import { nativeConversationKey, type NativeConversationRoute } from "../features/native-sessions/dock-navigation";
import { randomId } from "../random-id";
import { dockGroups } from "./dock-model";
import {
  isWorkspaceTool,
  type AutomaticWorkspace,
  type ConversationDockModel,
  type DockPanel,
  type WorkbenchSurface,
  singletonSurfaceTitles,
  restrictedSurface,
} from "./conversation-dock";

type NativeIdentity = Pick<NativeConversationRoute, "associationId" | "nativeDeviceId" | "hostId" | "remoteInstanceId">;
type SavedSurface =
  { surface: WorkbenchSurface["kind"]; entity?: string } | { surface: "native-conversation"; native: NativeIdentity };
function nativeIdentity(value: unknown): NativeIdentity | undefined {
  if (!record(value)) return;
  const { associationId, nativeDeviceId, hostId, remoteInstanceId } = value;
  if (!nativeHistoryId(associationId) || !nativeHistoryId(nativeDeviceId)) return;
  if (hostId === undefined && remoteInstanceId === undefined) return { associationId, nativeDeviceId };
  if (!nativeHistoryId(hostId) || !nativeHistoryId(remoteInstanceId)) return;
  return { associationId, nativeDeviceId, hostId, remoteInstanceId };
}

type SavedPanel =
  (Pick<DockPanel, "kind" | "conversationId" | "filePath" | "automatic"> & { agentId: string }) | SavedSurface;
const surfaceTitles = {
  groups: "群聊",
  knowledge: "知识库",
  browser: "浏览器",
  project: "项目",
  ...singletonSurfaceTitles,
};
function readSurface(value: Record<string, unknown>): WorkbenchSurface | undefined {
  const { surface: kind, entity } = value;
  if (kind === "native-conversation") {
    if (
      Object.keys(value).some((key) => key !== "surface" && key !== "native") ||
      !record(value.native) ||
      Object.keys(value.native).some(
        (key) => !["associationId", "nativeDeviceId", "hostId", "remoteInstanceId"].includes(key),
      )
    )
      return;
    const identity = nativeIdentity(value.native);
    if (!identity) return;
    const nativeRoute = { kind: "native-conversation" as const, ...identity };
    return { kind, nativeRoute, entity: nativeConversationKey(nativeRoute), restoredNative: true, title: "原生会话" };
  }
  if (typeof kind !== "string" || !Object.hasOwn(surfaceTitles, kind)) return;
  const surface = kind as keyof typeof surfaceTitles;
  if (
    entity !== undefined &&
    (typeof entity !== "string" ||
      (kind === "groups" || kind === "project"
        ? !/^[A-Za-z0-9_-]{1,100}$/.test(entity)
        : kind !== "knowledge" || !isKnowledgeDocumentId(entity)))
  )
    return;
  if (kind === "project" && !entity) return;
  return { kind: surface, entity, title: surfaceTitles[surface] };
}
type SavedGroup = { panels: SavedPanel[]; weight: number; selected: number };
type SavedTree = number | { weight: number; children: SavedTree[] };
type SavedWindow = {
  groups: SavedGroup[];
  tree?: SavedTree;
  rect?: IJsonRect;
  parkedTools?: (AutomaticWorkspace & { conversationId: string; agentId: string })[];
};

function saveTree(node: Node, groupIds: readonly string[]): SavedTree | undefined {
  if (node instanceof TabSetNode) {
    const index = groupIds.indexOf(node.getId());
    return index >= 0 ? index : undefined;
  }
  if (!(node instanceof RowNode)) return;
  return {
    weight: node.getWeight(),
    children: node.getChildren().flatMap((child) => {
      const branch = saveTree(child, groupIds);
      return branch === undefined ? [] : [branch];
    }),
  };
}

function restoreTree(
  value: unknown,
  groups: (NonNullable<IJsonRowNode["children"]>[number] | undefined)[],
): IJsonRowNode {
  let remaining = 256;
  const used = new Set<number>();
  function visit(node: unknown, depth: number): NonNullable<IJsonRowNode["children"]>[number] | undefined {
    if (--remaining < 0 || depth > 64) return;
    if (typeof node === "number" && Number.isInteger(node) && groups[node] && !used.has(node)) {
      used.add(node);
      return groups[node];
    }
    if (!record(node) || !Array.isArray(node.children) || node.children.length > 64) return;
    const children = node.children.flatMap((child) => {
      const result = visit(child, depth + 1);
      return result ? [result] : [];
    });
    if (!children.length) return;
    const weight =
      typeof node.weight === "number" && Number.isFinite(node.weight) && node.weight > 0
        ? Math.min(node.weight, 100)
        : 50;
    return { type: "row", id: randomId(), weight, children };
  }
  const root = visit(value, 0);
  if (root?.type === "row" && groups.every((group, index) => !group || used.has(index))) return root;
  return { type: "row", id: randomId(), children: groups.flatMap((group) => (group ? [group] : [])) };
}
const supportedKinds = new Set(["conversation", "files", "file", "git", "history", "activity"]);
const key = (owner: string) => `cwb-formal-dock-v1:${owner}`;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

function safePath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 4096 &&
    !value.includes("\0") &&
    !/^[A-Za-z]:/.test(value) &&
    value.split("/").every((part) => part && part !== "." && part !== "..")
  );
}

function rectangle(value: unknown): IJsonRect | undefined {
  if (!record(value)) return;
  const { x, y, width, height } = value as unknown as IJsonRect;
  if (
    ![x, y, width, height].every(Number.isFinite) ||
    width < 400 ||
    height < 320 ||
    width > 8192 ||
    height > 8192 ||
    Math.abs(x) > 65536 ||
    Math.abs(y) > 65536
  )
    return;
  return { x, y, width, height };
}

export function saveConversationDock(
  owner: string,
  dock: ConversationDockModel,
  conversations: readonly Conversation[],
) {
  const agents = new Map(conversations.filter((item) => !item.purpose).map((item) => [item.id, item.agentId]));
  const ids = new Set<string>([Model.MAIN_LAYOUT_ID]);
  dock.model.visitNodes((node) => {
    if (node instanceof TabNode) ids.add(node.getLayoutId());
  });
  const json = dock.model.toJson();
  const result: SavedWindow[] = [...ids].slice(0, 13).map((id) => {
    const groups = dockGroups(dock.model, id).slice(0, 64);
    const root = dock.model.getRootRow(id);
    return {
      ...(root
        ? {
            tree: saveTree(
              root,
              groups.map((group) => group.getId()),
            ),
          }
        : {}),
      groups: groups.map((group) => {
        const saved = group.getTabNodes().flatMap<{ nodeId: string; value: SavedPanel }>((node) => {
          const surface = dock.surfaces.get(node.getId());
          if (surface) {
            if (surface.kind === "native-conversation") {
              const native = nativeIdentity(surface.nativeRoute);
              return native ? [{ nodeId: node.getId(), value: { surface: surface.kind, native } }] : [];
            }
            return [{ nodeId: node.getId(), value: { surface: surface.kind, entity: surface.entity } }];
          }
          const panel = dock.panels.get(node.getId());
          if (!panel) return [];
          const { kind, conversationId, filePath, automatic } = panel;
          const agentId = agents.get(conversationId);
          return agentId
            ? [
                {
                  nodeId: node.getId(),
                  value: {
                    kind,
                    conversationId,
                    agentId,
                    ...(filePath ? { filePath } : {}),
                    ...(automatic ? { automatic: true } : {}),
                  },
                },
              ]
            : [];
        });
        return {
          weight: group.getWeight(),
          selected: Math.max(
            0,
            saved.findIndex(({ nodeId }) => group.getSelectedNode()?.getId() === nodeId),
          ),
          panels: saved.map(({ value }) => value),
        };
      }),
      ...(id === Model.MAIN_LAYOUT_ID
        ? {
            parkedTools: [...dock.parkedTools].slice(-64).flatMap(([conversationId, tools]) => {
              const agentId = agents.get(conversationId);
              return agentId ? [{ conversationId, agentId, ...tools }] : [];
            }),
          }
        : { rect: rectangle(json.subLayouts?.[id]?.rect) }),
    };
  });
  try {
    localStorage.setItem(key(owner), JSON.stringify(result));
  } catch {
    // Dock keeps working when local presentation storage is unavailable.
  }
}

export function restoreConversationDock(
  owner: string,
  dock: ConversationDockModel,
  conversations: readonly Conversation[],
) {
  let stored: unknown;
  try {
    const text = localStorage.getItem(key(owner));
    if (!text || text.length > 150_000) return;
    stored = JSON.parse(text);
  } catch {
    return;
  }
  if (!Array.isArray(stored) || stored.length > 13) return;
  const allowed = new Map(
    conversations
      .filter((conversation) => !conversation.purpose)
      .map((conversation) => [conversation.id, conversation]),
  );
  const seen = new Set<string>();
  let count = 0;
  const parsed = stored.flatMap((window, index) => {
    if (!record(window) || !Array.isArray(window.groups) || window.groups.length > 64) return [];
    const groups = window.groups.map((group) => {
      if (!record(group) || !Array.isArray(group.panels)) return undefined;
      const candidates = group.panels.slice(0, 64);
      const panels = candidates.flatMap((value, position) => {
        if (count >= 64 || !record(value)) return [];
        if (value.surface !== undefined) {
          const surface = readSurface(value);
          if (!surface) return [];
          const identity = surface.nativeRoute
            ? JSON.stringify([
                surface.kind,
                surface.nativeRoute.hostId,
                surface.nativeRoute.nativeDeviceId,
                surface.nativeRoute.associationId,
              ])
            : JSON.stringify([surface.kind, surface.entity]);
          if (seen.has(identity)) return [];
          seen.add(identity);
          count++;
          const id = "surface-" + randomId();
          dock.surfaces.set(id, surface);
          return [
            {
              position,
              node: {
                id,
                type: "tab",
                name: surface.title,
                component: "surface",
                ...(restrictedSurface(surface.kind) ? { enableDrag: false, enablePopout: false } : {}),
              },
            },
          ];
        }
        if (
          typeof value.conversationId !== "string" ||
          typeof value.kind !== "string" ||
          !supportedKinds.has(value.kind) ||
          (value.kind === "file" ? !safePath(value.filePath) : value.filePath !== undefined)
        )
          return [];
        const conversation = allowed.get(value.conversationId);
        if (!conversation || conversation.agentId !== value.agentId) return [];
        const panel = {
          kind: value.kind as DockPanel["kind"],
          conversationId: conversation.id,
          filePath: value.filePath as string | undefined,
          ...((value.kind === "file" || isWorkspaceTool(value.kind)) && value.automatic === true
            ? { automatic: true }
            : {}),
        };
        const id = dock.panelId(panel.conversationId, panel.kind, panel.filePath);
        if (seen.has(id)) return [];
        seen.add(id);
        count++;
        dock.panels.set(id, { id, ...panel });
        return [
          {
            node: {
              id,
              type: "tab",
              name: panel.filePath?.split("/").at(-1) ?? conversation.title ?? "会话",
              component: panel.kind,
            },
            position,
          },
        ];
      });
      if (!panels.length) return undefined;
      const weight =
        typeof group.weight === "number" && Number.isFinite(group.weight) && group.weight > 0 ? group.weight : 50;
      return {
        type: "tabset" as const,
        id: randomId(),
        weight: Math.min(weight, 100),
        selected: Math.max(
          0,
          panels.findIndex(({ position }) => position === group.selected),
        ),
        children: panels.map(({ node }) => node),
      };
    });
    if (index === 0 && Array.isArray(window.parkedTools)) {
      for (const entry of window.parkedTools.slice(0, 64)) {
        if (
          !record(entry) ||
          typeof entry.conversationId !== "string" ||
          allowed.get(entry.conversationId)?.agentId !== entry.agentId ||
          typeof entry.agentId !== "string" ||
          !Array.isArray(entry.tools)
        )
          continue;
        const tools = [...new Set(entry.tools.slice(0, 4).filter(isWorkspaceTool))];
        if (!tools.length) continue;
        const selected = isWorkspaceTool(entry.selected) && tools.includes(entry.selected) ? entry.selected : undefined;
        const width = typeof entry.width === "number" && entry.width > 0 && entry.width < 1 ? entry.width : undefined;
        const vertical =
          record(entry.vertical) &&
          isWorkspaceTool(entry.vertical.beside) &&
          (entry.vertical.direction === "above" || entry.vertical.direction === "below") &&
          typeof entry.vertical.share === "number" &&
          entry.vertical.share > 0 &&
          entry.vertical.share < 1
            ? ({
                beside: entry.vertical.beside,
                direction: entry.vertical.direction,
                share: entry.vertical.share,
              } as const)
            : undefined;
        dock.parkedTools.set(entry.conversationId, { tools, selected, width, vertical });
      }
    }
    const layout = restoreTree(window.tree, groups);
    return [{ layout, index, rect: rectangle(window.rect) }];
  });
  if (!count) return;
  const main = parsed.find(({ index }) => index === 0);
  const json: IJsonModel = {
    global: dock.model.toJson().global,
    layout: main?.layout ?? { type: "row", id: randomId() },
    subLayouts: Object.fromEntries(
      parsed
        .filter(({ index, layout }) => index !== 0 && layout.children?.length)
        .map(({ layout, rect }) => [randomId(), { type: "window" as const, layout, rect }]),
    ),
  };
  dock.restoreModel(json);
  const selected = dock.model.getActiveTabset() ?? dock.model.getFirstTabSet();
  const panel = selected?.getSelectedNode();
  if (panel instanceof TabNode) return dock.panels.get(panel.getId()) ?? dock.surfaces.get(panel.getId());
}
