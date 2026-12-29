import { createContext } from "react";
import type { Project } from "@cwb/runtime-core";

export type NativeEntry = { kind: "import" | "start"; hostId?: string; project?: Project };
export const NativeEntryContext = createContext<{
  entry?: NativeEntry;
  launch(entry: NativeEntry): void;
  close(): void;
  sidebar?: HTMLElement;
  setPreviewing(previewing: boolean): void;
  showPreviewOnly: boolean;
  attachSidebar(element: HTMLElement | null): void;
} | null>(null);
