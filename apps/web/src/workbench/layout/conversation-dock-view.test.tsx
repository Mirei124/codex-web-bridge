import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { Actions, Model } from "flexlayout-react";
import { ConversationDockModel } from "./conversation-dock";
import { ConversationDockView } from "./conversation-dock-view";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.querySelectorAll("iframe").forEach((frame) => frame.remove());
  localStorage.clear();
});

it("preserves a mixed dock across stopping and remount, while recording an explicit close", () => {
  vi.stubGlobal("cwbDockWindows", { counts: vi.fn() });
  const conversations = [
    { id: "a", agentId: "agent-a", title: "Alpha", cwd: "/alpha" },
    { id: "b", agentId: "agent-b", title: "Beta", cwd: "/beta" },
  ];
  const dock = new ConversationDockModel();
  const view = (model: ConversationDockModel, ready: boolean, available = ready ? conversations : []) => (
    <ConversationDockView
      dock={model}
      layoutOwner="test-owner"
      restoreReady={ready}
      visible
      dark={false}
      conversations={available}
      navigationToken={null}
      onSelect={() => {}}
      onCloseConversation={() => {}}
      renderPanel={() => null}
      renderSurface={() => null}
    />
  );
  const rendered = render(view(dock, true));
  act(() => {
    dock.open("a", "conversation", "Alpha");
    dock.open("b", "conversation", "Beta");
    dock.showSurface({ kind: "devices", title: "设备" });
    dock.model.doAction(Actions.deleteTab(dock.panelId("b", "conversation")));
  });
  const key = "cwb-formal-dock-v1:test-owner";
  const last = localStorage.getItem(key);
  expect(last).toContain('"conversationId":"a"');
  expect(last).not.toContain('"conversationId":"b"');
  rendered.rerender(view(dock, false));
  act(() => dock.model.doAction(Actions.selectTab(dock.panelId("a", "conversation"))));
  expect(localStorage.getItem(key)).toBe(last);
  rendered.unmount();

  const reboot = new ConversationDockModel();
  const restarted = render(view(reboot, false));
  act(() => reboot.showSurface({ kind: "preferences", title: "默认设置" }));
  expect(localStorage.getItem(key)).toBe(last);
  restarted.rerender(view(reboot, true));
  expect(reboot.model.getNodeById(reboot.panelId("a", "conversation"))).toBeDefined();
  expect(reboot.model.getNodeById(reboot.panelId("b", "conversation"))).toBeUndefined();
  expect([...reboot.surfaces.values()].some(({ kind }) => kind === "devices")).toBe(true);
});

it("restores an independent window after shutdown and forgets it after an intentional close", () => {
  vi.stubGlobal("cwbDockWindows", { counts: vi.fn() });
  const popouts: Window[] = [];
  vi.spyOn(window, "open").mockImplementation(() => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const popout = frame.contentWindow!;
    Object.assign(popout, {
      focus: vi.fn(),
      resizeTo: vi.fn(),
      resizeBy: vi.fn(),
      moveTo: vi.fn(),
      moveBy: vi.fn(),
      close: () => popout.dispatchEvent(new Event("beforeunload")),
    });
    popouts.push(popout);
    return popout;
  });
  const conversations = [{ id: "a", agentId: "agent-a", title: "Alpha", cwd: "/alpha" }];
  const first = new ConversationDockModel();
  const view = (dock: ConversationDockModel, ready: boolean) => (
    <ConversationDockView
      dock={dock}
      layoutOwner="popout-owner"
      restoreReady={ready}
      visible
      dark={false}
      conversations={ready ? conversations : []}
      navigationToken={null}
      onSelect={() => {}}
      onCloseConversation={() => {}}
      renderPanel={() => null}
      renderSurface={() => null}
    />
  );
  const key = "cwb-formal-dock-v1:popout-owner";
  const rendered = render(view(first, true));
  act(() => {
    first.showSurface({ kind: "devices", title: "设备" });
    first.open("a", "conversation", "Alpha");
  });
  act(() => first.model.doAction(Actions.popoutTab(first.panelId("a", "conversation"), "window")));
  expect(popouts).toHaveLength(1);
  act(() => popouts[0]!.dispatchEvent(new Event("load")));
  const last = localStorage.getItem(key);
  expect(last).toContain('"conversationId":"a"');
  rendered.rerender(view(first, false));
  act(() => popouts[0]!.close());
  expect(localStorage.getItem(key)).toBe(last);
  rendered.unmount();

  const reboot = new ConversationDockModel();
  render(view(reboot, true));
  const restored = reboot.model.getNodeById(reboot.panelId("a", "conversation"));
  expect(restored).toBeDefined();
  expect(restored?.getLayoutId()).not.toBe(Model.MAIN_LAYOUT_ID);
  expect(popouts).toHaveLength(2);
  act(() => popouts[1]!.dispatchEvent(new Event("load")));
  act(() => popouts[1]!.close());
  expect(localStorage.getItem(key)).not.toContain('"conversationId":"a"');
  expect(localStorage.getItem(key)).toContain('"surface":"devices"');
});
