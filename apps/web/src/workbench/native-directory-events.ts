import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { NativeSessionCacheTarget, NativeSessionDirectoryEntry } from "@cwb/runtime-core";

type Owner = Pick<DesktopBridge, "nativeSession">;
export type NativeDirectoryScope = { hostId?: string; instanceId?: string };
type TitleUpdate = NativeDirectoryScope &
  NativeSessionCacheTarget & { title: string; fromPrompt: boolean; updatedAt?: number };
type Listener = (revision: symbol, update?: TitleUpdate) => void;
const listeners = new WeakMap<Owner, Set<Listener>>();

export function notifyNativeDirectory(bridge: Owner, update?: TitleUpdate) {
  const revision = Symbol();
  listeners.get(bridge)?.forEach((notify) => notify(revision, update));
}

export function subscribeNativeDirectory(
  bridge: Owner,
  scope: NativeDirectoryScope,
  entries: () => readonly NativeSessionDirectoryEntry[] | undefined,
  refresh: (revision: symbol) => void,
  reading: () => boolean,
) {
  const updates = listeners.get(bridge) ?? new Set();
  listeners.set(bridge, updates);
  const notify: Listener = (revision, update) => {
    if (!update) {
      refresh(revision);
      return;
    }
    if (scope.hostId !== update.hostId || scope.instanceId !== update.instanceId) return;
    const { source, associationId, title, fromPrompt, updatedAt } = update;
    const rows = entries();
    const entry = rows?.find(
      (row) =>
        row.id === associationId &&
        row.engine === source.engine &&
        row.environmentId === source.environmentId &&
        row.deviceId === source.deviceId,
    );
    if (
      !rows ||
      (entry &&
        (reading() ||
          entry.title !== title ||
          !!entry.titleFromPrompt !== fromPrompt ||
          (updatedAt !== undefined && entry.updatedAt !== updatedAt)))
    )
      refresh(revision);
  };
  updates.add(notify);
  return () => {
    updates.delete(notify);
  };
}
