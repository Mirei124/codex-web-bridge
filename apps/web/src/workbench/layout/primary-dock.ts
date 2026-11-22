import { conversationDock } from "./conversation-dock";
export { ConversationDockModel as PrimaryDock } from "./conversation-dock";
export type { DockPanel as PrimaryPanel, DockPanelKind as PrimaryPanelKind } from "./conversation-dock";
/** Compatibility composition for the primary source, sharing the same model as remote panes. */
export function primaryDock(bridge: object, instanceId: string) {
  return conversationDock(bridge, JSON.stringify(["primary", instanceId]));
}
