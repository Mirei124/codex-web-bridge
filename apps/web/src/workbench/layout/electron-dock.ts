import { createContext } from "react";
import { Model, TabNode, type ModelLayout } from "flexlayout-react";
import type { ConversationDockModel } from "./conversation-dock";

declare global {
  interface Window {
    cwbDockWindows?: {
      close(id: string): void;
      focus(id: string | null): void;
      counts(source: string, total: number, windows: Record<string, number>): void;
    };
  }
}

export const DockWindowContext = createContext(Model.MAIN_LAYOUT_ID);

export function windowTabs(layout: ModelLayout) {
  const nodes: TabNode[] = [];
  layout.visitNodes((node) => {
    if (node instanceof TabNode) nodes.push(node);
  });
  return nodes;
}

export function reportDockDrafts(dock: ConversationDockModel, hasDraft: (id: string) => boolean, total: number) {
  const counts: Record<string, number> = {};
  dock.model.visitNodes((node) => {
    const id = node.getLayoutId();
    if (id === Model.MAIN_LAYOUT_ID || !(node instanceof TabNode)) return;
    const panel = dock.panels.get(node.getId());
    counts[id] = (counts[id] ?? 0) + (panel?.kind === "conversation" && hasDraft(panel.conversationId) ? 1 : 0);
  });
  window.cwbDockWindows?.counts(dock.identity, total, counts);
}
