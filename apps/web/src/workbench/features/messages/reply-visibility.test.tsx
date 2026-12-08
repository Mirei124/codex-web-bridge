import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConversationTranscript } from "./transcript";
import { readingHistory } from "./reading-test-fixture";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("waits for visibility, focus, and the end of the newest complete reply after older history loads", async () => {
  let focused = false;
  let visibility: DocumentVisibilityState = "hidden";
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("conversation-reply-end") ? new DOMRect(0, 100, 1, 1) : new DOMRect(0, 0, 400, 480);
  });
  let intersection: IntersectionObserverCallback | undefined;
  let target: Element | undefined;
  const disconnect = vi.fn();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: IntersectionObserverCallback) {
        intersection = callback;
      }
      observe(element: Element) {
        target = element;
      }
      disconnect = disconnect;
    },
  );
  const notify = (shown: boolean) => {
    const entry = {
      isIntersecting: shown,
      intersectionRect: shown ? new DOMRect(0, 100, 1, 1) : new DOMRect(),
    } as IntersectionObserverEntry;
    act(() => intersection?.([entry], {} as IntersectionObserver));
  };

  const executions = readingHistory("chat", "a", 46).map((execution, index) =>
    index < 2 ? execution : { ...execution, status: "queued" as const, output: undefined },
  );
  const reading = { activitySequence: 100, reply: { sequence: 40, executionId: "chat-round-2" }, readSequence: 0 };
  const markRead = vi.fn(async (_through: number) => {});
  const renderPane = (active = true, ready = true) => (
    <ConversationTranscript
      active={active}
      shown
      label="会话消息"
      tabId="fixture"
      executions={executions}
      steering={[]}
      quote={() => {}}
      reading={reading}
      markRead={ready ? markRead : undefined}
    />
  );

  const view = render(renderPane(true, false));
  fireEvent.click(screen.getByRole("button", { name: "加载更早消息" }));
  expect(intersection).toBeUndefined();
  view.rerender(renderPane());
  expect(target?.closest("article")).toHaveAttribute("data-reading-round", "chat-round-2");
  notify(false);
  visibility = "visible";
  fireEvent(document, new Event("visibilitychange"));
  notify(true);
  expect(markRead).not.toHaveBeenCalled();
  focused = true;
  fireEvent.focus(window);
  expect(markRead).toHaveBeenCalledExactlyOnceWith(40);
  notify(true);
  expect(markRead).toHaveBeenCalledOnce();

  view.rerender(renderPane(false));
  expect(disconnect).toHaveBeenCalled();
  notify(true);
  expect(markRead).toHaveBeenCalledOnce();
});

it("reattaches the observation when loading the latest reply from outside the initial window", () => {
  const observed = vi.fn();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe = observed;
      disconnect() {}
    },
  );
  const executions = readingHistory("chat", "a", 50);
  render(
    <ConversationTranscript
      active
      shown
      label="会话消息"
      tabId="fixture"
      executions={executions}
      steering={[]}
      quote={() => {}}
      reading={{ activitySequence: 50, reply: { sequence: 1, executionId: "chat-round-1" }, readSequence: 0 }}
      markRead={vi.fn(async () => {})}
    />,
  );
  expect(observed).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "加载更早消息" }));
  expect(observed.mock.calls[0]?.[0]?.closest("article")).toHaveAttribute("data-reading-round", "chat-round-1");
});
