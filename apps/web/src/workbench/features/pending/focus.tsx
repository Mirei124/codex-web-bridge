import { createContext, useContext, useEffect, useRef } from "react";
import type { PendingFocus, PendingLocation } from "./target";

export const PendingFocusContext = createContext<PendingFocus | undefined>(undefined);

export function usePendingFocus(location: PendingLocation | undefined, key: string, active = true) {
  const element = useRef<HTMLElement>(null);
  const applied = useRef<PendingFocus | undefined>(undefined);
  const focus = useContext(PendingFocusContext);
  const matches =
    active &&
    focus?.source === location?.source &&
    focus?.conversationId === location?.conversationId &&
    focus?.key === key;
  useEffect(() => {
    const target = element.current;
    if (!matches || !focus || !target || applied.current === focus) return;
    applied.current = focus;
    const disclosure = target.closest("details");
    if (disclosure) disclosure.open = true;
    target.scrollIntoView?.({ block: "nearest" });
    target.focus({ preventScroll: true });
  }, [focus, matches]);
  return element;
}
