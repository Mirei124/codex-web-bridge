import type { NativeSessionOutputs } from "@cwb/runtime-core";
import { createContext } from "react";
import type { WorkbenchRoute } from "../../navigation/routes";

export type NativeConversationRoute = Extract<WorkbenchRoute, { kind: "native-conversation" }>;
export const NativeDockNavigation = createContext<
  ((route: NativeConversationRoute, restoreImport?: () => void) => void) | undefined
>(undefined);
export function nativeConversationKey(route: NativeConversationRoute) {
  return JSON.stringify([route.hostId, route.remoteInstanceId, route.nativeDeviceId, route.associationId]);
}

export type NativeImportReturn = {
  host: string;
  engine: "codex" | "claude";
  drafts: Record<string, { cwd: string; text: string }>;
  filter: { query: string; cwd: string };
  query: string;
  cwd: string;
  discoveryId?: string;
  archived?: boolean;
  savedPage?: { value: NativeSessionOutputs["discover"]; instanceId: string; directoryId?: string; scrollTop: number };
};
const imports = new WeakMap<object, Map<string, NativeImportReturn>>();
function importKey(host?: string, projectId?: string, instanceId?: string) {
  return JSON.stringify([host, projectId, instanceId]);
}
export function rememberNativeImport(
  owner: object,
  host: string | undefined,
  projectId: string | undefined,
  view: NativeImportReturn,
  instanceId?: string,
) {
  let records = imports.get(owner);
  if (!records) imports.set(owner, (records = new Map()));
  records.set(importKey(host, projectId, instanceId), view);
}
export function nativeImportReturn(owner: object, host?: string, projectId?: string, instanceId?: string) {
  return imports.get(owner)?.get(importKey(host, projectId, instanceId));
}
