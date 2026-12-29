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

type NativeDirectoryResult = readonly NativeSessionDirectoryEntry[] | undefined;
type Read = { result: Promise<NativeDirectoryResult>; revision?: symbol; next?: Promise<NativeDirectoryResult> };
const inFlight = new WeakMap<DesktopBridge, Map<string, Read>>();

export function readNativeDirectory(
  bridge: DesktopBridge,
  { hostId, instanceId }: NativeDirectoryScope,
  revision?: symbol,
) {
  const reads = inFlight.get(bridge) ?? new Map<string, Read>();
  inFlight.set(bridge, reads);
  const key = JSON.stringify([hostId, instanceId]);
  const start = () => {
    const client = new NativeSessionsClient(bridge, hostId);
    const pending: Read = {
      revision,
      result: (async () => {
        await client.connect(instanceId);
        const identity = client.identity();
        if (!identity || (instanceId && identity.instanceId !== instanceId)) return;
        const { entries } = await nativeOutput(client, {}, "directory").catch(() =>
          nativeOutput(client, {}, "associations"),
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

export function useNativeDirectory(bridge: DesktopBridge, enabled: boolean, instanceId?: string, hostId?: string) {
  const key = JSON.stringify([hostId, instanceId, enabled]);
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
        let entries = await readNativeDirectory(bridge, scope, change);
        if (ticket !== revision) return;
        known = entries;
        if (!entries && hostId) {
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
  }, [bridge, enabled, hostId, instanceId, key]);
  return result?.key === key ? result.entries : [];
}
