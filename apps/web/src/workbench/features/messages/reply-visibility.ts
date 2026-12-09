import { useContext, useEffect, useRef, type RefObject } from "react";
import { DockWindowContext } from "../../layout/electron-dock";
import type { ConversationReading } from "@cwb/runtime-core";

/** A mounted pane can be hidden, unfocused, or following a newer user message below the reply. */
export function useVisibleReply(
  scroller: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  firstVisibleId: string | undefined,
  reading: ConversationReading | undefined,
  markRead: ((through: number) => Promise<void>) | undefined,
) {
  const dockWindow = useContext(DockWindowContext);
  const send = useRef(markRead);
  send.current = markRead;
  const attempted = useRef(0);
  const through = reading?.reply?.sequence;
  const executionId = reading?.reply?.executionId;
  const unread = through !== undefined && through > (reading?.readSequence ?? 0);

  useEffect(() => {
    const viewport = scroller.current;
    if (!enabled || !unread || !through || !viewport) return;
    const round = [...viewport.querySelectorAll<HTMLElement>("[data-reading-round]")].find(
      (candidate) => candidate.dataset.readingRound === executionId,
    );
    const reply = round?.querySelector<HTMLElement>(".conversation-reply-end");
    if (!reply) return;
    const document = viewport.ownerDocument;
    const window = document.defaultView;
    const Observer = window?.IntersectionObserver ?? globalThis.IntersectionObserver;
    if (!Observer) return;
    let intersects = false;
    let live = true;
    const observeRead = () => {
      const mark = send.current;
      if (
        !live ||
        !mark ||
        !intersects ||
        document.visibilityState !== "visible" ||
        !document.hasFocus() ||
        attempted.current >= through
      )
        return;
      // The observer callback may be queued before a scroll hides the reply.
      const box = reply.getBoundingClientRect();
      const bounds = viewport.getBoundingClientRect();
      if (box.bottom <= Math.max(0, bounds.top) || box.top >= Math.min(window?.innerHeight ?? 0, bounds.bottom)) return;
      const previous = attempted.current;
      attempted.current = through;
      void mark(through).catch(() => {
        if (attempted.current === through) attempted.current = previous;
      });
    };
    const observer = new Observer(([entry]) => {
      intersects = !!entry?.isIntersecting && entry.intersectionRect.height > 0 && entry.intersectionRect.width > 0;
      observeRead();
    });
    observer.observe(reply);
    document.addEventListener("visibilitychange", observeRead);
    window?.addEventListener("focus", observeRead);
    return () => {
      live = false;
      intersects = false;
      observer.disconnect();
      document.removeEventListener("visibilitychange", observeRead);
      window?.removeEventListener("focus", observeRead);
    };
  }, [scroller, enabled, firstVisibleId, unread, through, executionId, dockWindow]);
}
