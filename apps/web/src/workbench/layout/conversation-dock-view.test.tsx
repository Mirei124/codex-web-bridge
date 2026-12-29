import { useContext, useLayoutEffect } from "react";
import { NativeWorkspaceRailContext } from "./native-workspace-rail";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { Actions, DockLocation, Model } from "flexlayout-react";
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

it("restores independent window title and follows selection until intentional close", async () => {
  vi.stubGlobal("cwbDockWindows", { counts: vi.fn() });
  const popouts: Window[] = [];
  vi.spyOn(window, "open").mockImplementation(() => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const popout = frame.contentWindow!;
    Object.assign(popout, {
      focus: vi.fn(),
      ResizeObserver: window.ResizeObserver,
      resizeTo: vi.fn(),
      resizeBy: vi.fn(),
      moveTo: vi.fn(),
      moveBy: vi.fn(),
      close: () => popout.dispatchEvent(new Event("beforeunload")),
    });
    popouts.push(popout);
    return popout;
  });
  const conversations = [
    { id: "a", agentId: "agent-a", title: "Alpha", cwd: "/alpha" },
    { id: "b", agentId: "agent-b", title: "Beta", cwd: "/beta" },
  ];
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
    first.open("b", "conversation", "Beta");
  });
  act(() => first.model.doAction(Actions.popoutTab(first.panelId("a", "conversation"), "window")));
  expect(popouts).toHaveLength(1);
  act(() => popouts[0]!.dispatchEvent(new Event("load")));
  await waitFor(() => expect(popouts[0]!.document.title).toBe("Alpha"));
  const firstTab = first.model.getNodeById(first.panelId("a", "conversation"))!;
  act(() =>
    first.model.doAction(
      Actions.moveNode(
        first.panelId("b", "conversation"),
        firstTab.getParent()!.getId(),
        DockLocation.CENTER,
        -1,
        true,
      ),
    ),
  );
  act(() => first.model.doAction(Actions.selectTab(first.panelId("a", "conversation"))));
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
  await waitFor(() => expect(popouts[1]!.document.title).toBe("Alpha"));
  expect(within(popouts[1]!.document.body).getByRole("group", { name: "打开此会话工作区" })).toBeVisible();
  expect(within(document.body).queryAllByRole("group", { name: "打开此会话工作区" })).toHaveLength(0);
  act(() => reboot.model.doAction(Actions.selectTab(reboot.panelId("b", "conversation"))));
  expect(popouts[1]!.document.title).toBe("Beta");
  act(() => reboot.model.doAction(Actions.renameTab(reboot.panelId("b", "conversation"), "Renamed Beta")));
  expect(popouts[1]!.document.title).toBe("Renamed Beta");
  act(() => reboot.model.doAction(Actions.deleteTab(reboot.panelId("b", "conversation"))));
  await waitFor(() => expect(popouts[1]!.document.title).toBe("Alpha"));
  const tools = within(popouts[1]!.document.body).getByRole("group", { name: "打开此会话工作区" });
  for (const name of ["文件", "Git", "历史", "活动与审批"])
    expect(within(tools).getByRole("button", { name })).toBeVisible();
  fireEvent.click(within(tools).getByRole("button", { name: "Git" }));
  const git = reboot.model.getNodeById(reboot.panelId("a", "git"));
  expect(git?.getLayoutId()).toBe(restored?.getLayoutId());
  act(() => popouts[1]!.close());
  expect(localStorage.getItem(key)).not.toContain('"conversationId":"a"');
  expect(localStorage.getItem(key)).toContain('"surface":"devices"');
});

function TestNativePane({
  association,
  choose,
}: {
  association: string;
  choose: (association: string, tool: string) => void;
}) {
  const rail = useContext(NativeWorkspaceRailContext);
  useLayoutEffect(() => {
    rail?.({ choose: (tool) => choose(association, tool) });
    return () => rail?.();
  }, [association, choose, rail]);
  return <div>{association}</div>;
}

it("routes the shared tool rail to the selected native surface without creating a managed conversation", async () => {
  const choose = vi.fn();
  const dock = new ConversationDockModel();
  const view = render(
    <ConversationDockView
      dock={dock}
      visible
      dark={false}
      conversations={[]}
      navigationToken={null}
      onSelect={() => {}}
      onCloseConversation={() => {}}
      renderPanel={() => null}
      renderSurface={(surface) => <TestNativePane association={surface.entity!} choose={choose} />}
    />,
  );
  act(() => {
    dock.showSurface({ kind: "native-conversation", entity: "local-a", title: "本机" });
    dock.showSurface({ kind: "native-conversation", entity: "worker-a", title: "Worker" });
  });
  fireEvent.click(await view.findByRole("button", { name: "Git" }));
  expect(choose).toHaveBeenCalledWith("worker-a", "git");
  const first = [...dock.surfaces.entries()].find(([, surface]) => surface.entity === "local-a")![0];
  act(() => dock.model.doAction(Actions.selectTab(first)));
  fireEvent.click(await view.findByRole("button", { name: "历史" }));
  expect(choose).toHaveBeenLastCalledWith("local-a", "history");
  expect(dock.panels.size).toBe(0);
});
