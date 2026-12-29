import { createContext } from "react";
import type { WorkspacePanelKind } from "./panel-identity";

export type NativeWorkspaceRail = {
  selected?: WorkspacePanelKind;
  choose(kind: WorkspacePanelKind, trigger: HTMLButtonElement): void;
};
export const NativeWorkspaceRailContext = createContext<((value?: NativeWorkspaceRail) => void) | undefined>(undefined);
