import {
  workspacePanelKinds,
  workspacePanelKey,
  type WorkspacePanelIdentity,
  type PanelTargetState,
  type StableWorkspaceTarget,
} from "./panel-identity";
export interface SafeDockGroup {
  id: "left" | "right";
  weight: number;
  selected: string | null;
  panels: WorkspacePanelIdentity[];
}
export interface SafeDockLayout {
  version: 1;
  groups: SafeDockGroup[];
}
const invalid = (): never => {
  throw Error("工作区布局无效；请重新打开需要的标签。");
};
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
};
function keys(value: Record<string, unknown>, expected: string[]) {
  if (Object.keys(value).sort().join(",") !== expected.sort().join(",")) invalid();
}
function identifier(value: unknown): string {
  if (typeof value !== "string" || !value.length || value.length > 512 || /[\u0000-\u0020\u007f]/u.test(value))
    return invalid();
  return value;
}
/** Decode an allowlisted presentation projection, never a library model/config object. */
export function decodeSafeDockLayout(input: unknown): SafeDockLayout {
  if (typeof input === "string") {
    if (input.length > 131072) return invalid();
    try {
      input = JSON.parse(input);
    } catch {
      return invalid();
    }
  }
  const layout = object(input);
  keys(layout, ["version", "groups"]);
  if (layout.version !== 1 || !Array.isArray(layout.groups) || layout.groups.length < 1 || layout.groups.length > 2)
    return invalid();
  const groupIds = new Set<string>(),
    panelIds = new Set<string>(),
    panelTargets = new Set<string>();
  let count = 0;
  return {
    version: 1,
    groups: layout.groups.map((value): SafeDockGroup => {
      const group = object(value);
      keys(group, ["id", "weight", "selected", "panels"]);
      if (
        (group.id !== "left" && group.id !== "right") ||
        groupIds.has(group.id) ||
        typeof group.weight !== "number" ||
        !Number.isFinite(group.weight) ||
        group.weight <= 0 ||
        group.weight > 100 ||
        !Array.isArray(group.panels)
      )
        return invalid();
      groupIds.add(group.id);
      const panels = group.panels.map((value): WorkspacePanelIdentity => {
        if (++count > 64) return invalid();
        const panel = object(value);
        keys(panel, ["id", "kind", "target"]);
        const target = object(panel.target);
        keys(target, ["deviceId", "conversationId"]);
        const id = identifier(panel.id);
        if (panelIds.has(id) || !workspacePanelKinds.includes(panel.kind as WorkspacePanelIdentity["kind"]))
          return invalid();
        const result: WorkspacePanelIdentity = {
          id,
          kind: panel.kind as WorkspacePanelIdentity["kind"],
          target: { deviceId: identifier(target.deviceId), conversationId: identifier(target.conversationId) },
        };
        const identity = workspacePanelKey(result);
        if (panelTargets.has(identity)) return invalid();
        panelIds.add(id);
        panelTargets.add(identity);
        return result;
      });
      const selected = group.selected === null ? null : identifier(group.selected);
      if ((panels.length && selected === null) || (selected !== null && !panels.some((panel) => panel.id === selected)))
        return invalid();
      return { id: group.id, weight: group.weight, selected, panels };
    }),
  };
}
export function encodeSafeDockLayout(layout: SafeDockLayout): string {
  return JSON.stringify(decodeSafeDockLayout(layout));
}
/** Loading is not absence. This projection performs no reads, writes, or target creation. */
export function resolveDockPanelTargets(
  layout: SafeDockLayout,
  resolve: (target: StableWorkspaceTarget) => PanelTargetState,
): ReadonlyMap<string, PanelTargetState> {
  return new Map(layout.groups.flatMap((group) => group.panels.map((panel) => [panel.id, resolve(panel.target)])));
}
