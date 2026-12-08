import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { errorMessage, WorkbenchClient } from "./client";
export function useWorkbench(bridge: DesktopBridge) {
  const client = useMemo(() => new WorkbenchClient(bridge), [bridge]);
  useEffect(() => client.start(), [client]);
  return {
    ...useSyncExternalStore(client.subscribe, client.getState),
    refresh: () => client.refresh(),
    readLatest: (id: string) => client.readLatest(id),
  };
}
export function useAction() {
  const mounted = useRef(true);
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const run = async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (failure) {
      if (mounted.current) setError(errorMessage(failure, "操作失败，请重试"));
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const clearError = useCallback(() => setError(undefined), []);
  return { run, busy, error, clearError, isMounted: () => mounted.current };
}
