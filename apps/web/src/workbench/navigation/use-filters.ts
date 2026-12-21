import { useState } from "react";
import { initialNavigationFilters, type NavigationFilters } from "./filters";

/** Filtering is presentation state for this device generation, independent of navigation and execution. */
export function useNavigationFilters(scope: string) {
  const [state, setState] = useState(() => ({ scope, filters: initialNavigationFilters() }));
  // Forget the previous instance even when the user has not edited the new instance's filters.
  if (state.scope !== scope) setState({ scope, filters: initialNavigationFilters() });
  const filters = state.scope === scope ? state.filters : initialNavigationFilters();
  const updateFilters = (patch: Partial<NavigationFilters>) => {
    setState((current) => ({
      scope,
      filters: { ...(current.scope === scope ? current.filters : initialNavigationFilters()), ...patch },
    }));
  };
  return { filters, updateFilters, resetFilters: () => setState({ scope, filters: initialNavigationFilters() }) };
}
