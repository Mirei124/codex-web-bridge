import { useEffect, useMemo, useRef, useState } from "react";
import { NavigationController } from "./controller";
import { HashNavigationHistory } from "./history";
import { routeFromHash, type WorkbenchRoute } from "./routes";
export function useNavigation(options: {
  allow?: (target: WorkbenchRoute) => boolean;
  hasPanel: () => boolean;
  leave: () => Promise<void>;
  resolve: (route: WorkbenchRoute) => Promise<WorkbenchRoute | undefined>;
  ready: boolean;
  readyVersion?: unknown;
  collapse: (target: WorkbenchRoute) => void;
}) {
  const [route, setRoute] = useState<WorkbenchRoute>({ kind: "welcome" });
  const [navigationError, setNavigationError] = useState<string>();
  const live = useRef({ ...options, route });
  live.current = { ...options, route };
  const history = useRef<HashNavigationHistory | undefined>(undefined);
  const current = useRef(route);
  const commit = (target: WorkbenchRoute) => {
    current.current = target;
    setRoute(target);
  };
  const controller = useMemo(
    () =>
      new NavigationController({
        current: () => current.current,
        allow: (target) => live.current.allow?.(target) ?? true,
        hasPanel: () => live.current.hasPanel(),
        leave: () => live.current.leave(),
        commit,
        collapse: (target) => live.current.collapse(target),
        error: setNavigationError,
      }),
    [],
  );
  useEffect(() => {
    const manager = new HashNavigationHistory({
      window,
      controller,
      current: () => current.current,
      commit,
      resolve: (target) => live.current.resolve(target),
      error: setNavigationError,
    });
    history.current = manager;
    return () => {
      manager.dispose();
      if (history.current === manager) history.current = undefined;
    };
  }, [controller]);
  useEffect(() => {
    const initial = routeFromHash(window.location.hash);
    const needsEntities = initial && Object.keys(initial).some((key) => key !== "kind");
    if (options.ready || !needsEntities) void history.current?.restoreInitial();
  }, [options.ready, options.readyVersion]);
  return {
    route,
    navigationError,
    setNavigationError,
    navigate: (target: WorkbenchRoute, alreadyAllowed?: boolean) => history.current?.navigate(target, alreadyAllowed),
    capture: () => controller.capture(),
  };
}
