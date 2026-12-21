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
    revealPendingCard(target);
  }, [focus, matches]);
  return element;
}

export function revealPendingCard(target: HTMLElement) {
  let disclosure = target.closest("details");
  while (disclosure) {
    disclosure.open = true;
    disclosure = disclosure.parentElement?.closest("details") ?? null;
  }
  target.scrollIntoView?.({ block: "nearest" });
  target.focus({ preventScroll: true });
}
