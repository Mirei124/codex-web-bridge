import type { StoredExecution } from "@cwb/runtime-core";
import { fireEvent } from "@testing-library/react";
import { vi } from "vitest";

export function readingHistory(conversationId: string, agentId: string, count = 85): StoredExecution[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `${conversationId}-round-${index + 1}`,
    conversationId,
    agentId,
    input: `Question ${index + 1}`,
    output: `Answer ${index + 1}`,
    status: "completed",
    attempts: 1,
  }));
}

export function mockReadingGeometry() {
  const positions = new WeakMap<HTMLElement, number>();
  const visibleHeight = 120;
  const historyControlHeight = (element: HTMLElement) =>
    element.querySelector(".conversation-history-control") ? 40 : 0;
  const roundHeight = (element: Element) => 30 + (element.textContent?.length ?? 0);
  const rounds = (element: HTMLElement) => [...element.querySelectorAll("[data-reading-round]")];
  const height = (element: HTMLElement) =>
    historyControlHeight(element) + rounds(element).reduce((sum, round) => sum + roundHeight(round), 0);
  const rect = (top: number, blockSize: number): DOMRect => new DOMRect(0, top, 400, blockSize);
  const prototype = HTMLElement.prototype;
  const originalBounds = prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("conversation-transcript") ? visibleHeight : 0;
  });
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("conversation-transcript") ? height(this) : 0;
  });
  vi.spyOn(HTMLElement.prototype, "scrollTop", "get").mockImplementation(function (this: HTMLElement) {
    return positions.get(this) ?? 0;
  });
  vi.spyOn(HTMLElement.prototype, "scrollTop", "set").mockImplementation(function (this: HTMLElement, value: number) {
    positions.set(
      this,
      this.classList.contains("conversation-transcript")
        ? Math.max(0, Math.min(value, height(this) - visibleHeight))
        : value,
    );
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("conversation-transcript")) return rect(0, visibleHeight);
    const scroller = this.closest<HTMLElement>(".conversation-transcript");
    if (!this.dataset.readingRound || !scroller) return originalBounds.call(this);
    const visibleRounds = rounds(scroller);
    const top =
      historyControlHeight(scroller) +
      visibleRounds.slice(0, visibleRounds.indexOf(this)).reduce((sum, round) => sum + roundHeight(round), 0);
    return rect(top - scroller.scrollTop, roundHeight(this));
  });
}

export function readRound(view: HTMLElement, round: HTMLElement) {
  view.scrollTop += round.getBoundingClientRect().top + 6;
  fireEvent.scroll(view);
}

export function latestOffset(view: HTMLElement) {
  return view.scrollHeight - view.clientHeight;
}

export function mockVisibleReplies() {
  const current = new Map<Element, IntersectionObserverCallback>();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("conversation-reply-end") ? new DOMRect(0, 50, 1, 1) : new DOMRect(0, 0, 400, 500);
  });
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      private element?: Element;
      constructor(private readonly onVisible: IntersectionObserverCallback) {}
      observe(element: Element) {
        this.element = element;
        current.set(element, this.onVisible);
      }
      disconnect() {
        if (this.element) current.delete(this.element);
      }
    },
  );
  return (executionId: string) => {
    for (const [target, callback] of current) {
      if (target.closest<HTMLElement>("[data-reading-round]")?.dataset.readingRound !== executionId) continue;
      callback(
        [{ isIntersecting: true, intersectionRect: new DOMRect(0, 50, 1, 1) } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    }
  };
}
