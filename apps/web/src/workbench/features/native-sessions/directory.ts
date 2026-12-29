import { useEffect, useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { NativeSessionDirectoryEntry } from "@cwb/runtime-core";
import { NativeSessionsClient } from "../../native-sessions-client";
import {
  notifyNativeDirectory,
  subscribeNativeDirectory,
  type NativeDirectoryScope,
} from "../../native-directory-events";
import { nativeOutput } from "./protocol";

export const nativeDirectoryChanged = notifyNativeDirectory;

const emptyDirectory: readonly NativeSessionDirectoryEntry[] = [];
type NativeDirectoryResult = readonly NativeSessionDirectoryEntry[] | undefined;
type Read = { result: Promise<NativeDirectoryResult>; revision?: symbol; next?: Promise<NativeDirectoryResult> };
const inFlight = new WeakMap<DesktopBridge, Map<string, Read>>();

export function readNativeDirectory(
  bridge: DesktopBridge,
  { hostId, instanceId }: NativeDirectoryScope,
  revision?: symbol,
  archived = false,
) {
  const reads = inFlight.get(bridge) ?? new Map<string, Read>();
  inFlight.set(bridge, reads);
  const key = JSON.stringify([hostId, instanceId, archived]);
  const start = () => {
    const client = new NativeSessionsClient(bridge, hostId);
    const pending: Read = {
      revision,
      result: (async () => {
        await client.connect(instanceId);
        const identity = client.identity();
        if (!identity || (instanceId && identity.instanceId !== instanceId)) return;
        const filter = archived ? { archived: true as const } : {};
        const { entries } = await nativeOutput(client, { ...filter, includeActivity: true }, "directory").catch(() =>
          nativeOutput(client, filter, "directory").catch(() =>
            archived ? { entries: [] } : nativeOutput(client, {}, "associations"),
          ),
        );
        return entries;
      })().finally(() => {
        if (reads.get(key) === pending && !pending.next) reads.delete(key);
        client.dispose();
      }),
    };
    reads.set(key, pending);
    return pending.result;
  };
  const pending = reads.get(key);
  if (!pending) return start();
  if (pending.next) return pending.next;
  if (!revision || pending.revision === revision) return pending.result;
  pending.next = pending.result.then(start, start);
  return pending.next;
}

export function useNativeDirectory(
  bridge: DesktopBridge,
  enabled: boolean,
  instanceId?: string,
  hostId?: string,
  archived = false,
  online = true,
) {
  const key = JSON.stringify([hostId, instanceId, enabled, archived, online]);
  const [result, setResult] = useState<{ key: string; entries: readonly NativeSessionDirectoryEntry[] }>();
  useEffect(() => {
    if (!enabled || (!instanceId && !hostId)) return;
    const scope = { instanceId, hostId };
    let revision = 0;
    let known: NativeDirectoryResult;
    let reading = false;
    const read = (change?: symbol) => {
      reading = true;
      const ticket = ++revision;
      void (async () => {
        let entries = online ? await readNativeDirectory(bridge, scope, change, archived) : undefined;
        if (ticket !== revision) return;
        known = entries;
        if (!entries && hostId && !archived) {
          const value = await bridge.nativeSession({ hostId, offlineDirectory: true, instanceId });
          if ("operation" in value && value.operation === "offlineAssociations") entries = value.value.entries;
        }
        if (ticket === revision) setResult({ key, entries: entries ?? [] });
      })()
        .catch(() => {
          if (ticket === revision) known = undefined;
        })
        .finally(() => {
          if (ticket === revision) reading = false;
        });
    };
    const unsubscribe = subscribeNativeDirectory(
      bridge,
      scope,
      () => known,
      read,
      () => reading,
    );
    read();
    return () => {
      revision++;
      unsubscribe();
    };
  }, [archived, bridge, enabled, hostId, instanceId, key, online]);
  return result?.key === key ? result.entries : emptyDirectory;
}
