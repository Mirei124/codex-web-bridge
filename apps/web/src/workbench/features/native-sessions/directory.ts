import { useEffect, useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { NativeSessionDirectoryEntry } from "@cwb/runtime-core";
import { NativeSessionsClient } from "../../native-sessions-client";
import { nativeOutput } from "./protocol";

const listeners = new WeakMap<DesktopBridge, Set<() => void>>();
export function nativeDirectoryChanged(bridge: DesktopBridge) {
  listeners.get(bridge)?.forEach((notify) => notify());
}

export function useNativeDirectory(bridge: DesktopBridge, enabled: boolean, instanceId?: string, hostId?: string) {
  const key = JSON.stringify([hostId, instanceId, enabled]);
  const [result, setResult] = useState<{ key: string; entries: readonly NativeSessionDirectoryEntry[] }>();
  useEffect(() => {
    if (!enabled || (!instanceId && !hostId)) return;
    let revision = 0;
    const client = new NativeSessionsClient(bridge, hostId);
    const updates = listeners.get(bridge) ?? new Set();
    listeners.set(bridge, updates);
    const read = () => {
      const ticket = ++revision;
      void (async () => {
        await client.connect(instanceId);
        if (ticket !== revision) return;
        const entries = client.identity()
          ? await nativeOutput(client, {}, "directory").catch(() => nativeOutput(client, {}, "associations"))
          : hostId
            ? await client
                .directory(instanceId)
                .then((value) =>
                  "operation" in value && value.operation === "offlineAssociations" ? value.value : { entries: [] },
                )
            : { entries: [] };
        if (ticket === revision) setResult({ key, entries: entries.entries });
      })().catch(() => {});
    };
    updates.add(read);
    read();
    return () => {
      revision++;
      updates.delete(read);
      client.dispose();
    };
  }, [bridge, enabled, hostId, instanceId, key]);
  return result?.key === key ? result.entries : [];
}
