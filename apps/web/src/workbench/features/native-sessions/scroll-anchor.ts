import { useLayoutEffect, useRef, type RefObject } from "react";

export function useNativeHistoryAnchor(history: RefObject<HTMLDivElement | null>, displayed: unknown) {
  const pending = useRef<{ item: Element; scroller: HTMLElement; top: number } | undefined>(undefined);
  useLayoutEffect(() => {
    const anchor = pending.current;
    pending.current = undefined;
    if (anchor?.item.isConnected) anchor.scroller.scrollTop += anchor.item.getBoundingClientRect().top - anchor.top;
  }, [displayed]);
  return () => {
    const region = history.current;
    const element = region?.parentElement;
    const win = region?.ownerDocument.defaultView;
    if (!region || !element || !win) return;
    for (let scroller: HTMLElement | null = element; scroller; scroller = scroller.parentElement) {
      const overflow = win.getComputedStyle(scroller).overflowY;
      if (overflow !== "auto" && overflow !== "scroll") continue;
      const frame = scroller.getBoundingClientRect();
      const firstVisible = Array.from(region.children).find(
        (child) => child.getBoundingClientRect().bottom > frame.top,
      );
      if (firstVisible)
        pending.current = { item: firstVisible, scroller, top: firstVisible.getBoundingClientRect().top };
      break;
    }
  };
}
