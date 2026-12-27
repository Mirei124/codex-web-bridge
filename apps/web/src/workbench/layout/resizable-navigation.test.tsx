import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { canonicalBrowserChrome, defaultBrowserChrome, type DesktopBridge } from "@cwb/desktop-contracts";
import { WorkbenchAppearance } from "../components/appearance";
import { ChromeLayoutClient } from "./chrome-client";
import { ChromeLayoutRecovery, ResizableNavigation } from "./resizable-navigation";
import type { BrowserClient } from "../features/browser/client";
import { deferred, flush } from "../test-bridge";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function pointerEvents() {
  vi.stubGlobal(
    "PointerEvent",
    class extends MouseEvent {
      readonly pointerId: number;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 0;
      }
    },
  );
}

function fixture(width = 1280) {
  const viewport = { width, height: 800, zoom: 1 },
    release = vi.fn();
  const browser = {
    hasPanel: true,
    setChromeGeneration: vi.fn(),
    coverPresentation: vi.fn<BrowserClient["coverPresentation"]>(async () => release),
  };
  const bridge = {
    readBrowserChromeLayout: vi.fn(async () => canonicalBrowserChrome(defaultBrowserChrome, viewport, 1)),
    configureBrowserChrome: vi.fn<DesktopBridge["configureBrowserChrome"]>(async (input) => ({
      requestId: input.requestId,
      layout: canonicalBrowserChrome(input.preferences, viewport, input.expectedGeneration + 1),
    })),
  };
  const client = new ChromeLayoutClient(
    bridge as unknown as DesktopBridge,
    browser as unknown as BrowserClient,
    () => viewport,
    async () => {},
  );
  return { client, browser, bridge };
}
it("public separator supports rail snapping and sidebar keyboard widths without another drag implementation", () => {
  const f = fixture();
  render(
    <>
      <ResizableNavigation client={f.client} kind="rail">
        <aside id="workbench-functions">功能</aside>
      </ResizableNavigation>
      <ResizableNavigation client={f.client} kind="sidebar">
        <aside id="workbench-navigation">列表</aside>
      </ResizableNavigation>
    </>,
  );
  const rail = screen.getByRole("separator", { name: "功能栏宽度" });
  fireEvent.keyDown(rail, { key: "ArrowRight" });
  expect(rail).toHaveAttribute("aria-valuenow", "160");
  fireEvent.keyDown(rail, { key: "ArrowLeft" });
  expect(rail).toHaveAttribute("aria-valuenow", "50");
  fireEvent.keyDown(rail, { key: "End" });
  expect(rail).toHaveAttribute("aria-valuenow", "200");
  const side = screen.getByRole("separator", { name: "会话列表宽度" });
  fireEvent.keyDown(side, { key: "Home" });
  expect(side).toHaveAttribute("aria-valuenow", "196");
  expect(f.bridge.configureBrowserChrome).not.toHaveBeenCalled();
});
it("800px explicit navigation occupying the center has no incompatible sidebar resize handle", () => {
  const f = fixture(800);
  render(
    <ResizableNavigation client={f.client} kind="sidebar">
      <aside>列表</aside>
    </ResizableNavigation>,
  );
  act(() => {
    void f.client.set({ railWidth: 200, sidebarWidth: 420, sidebarCollapsed: false });
  });
  expect(f.client.getSnapshot().display.effective).toMatchObject({ sidebarWidth: 600, workspaceHidden: true });
  expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  expect(document.querySelector(".chrome-sidebar")).toHaveStyle({ width: "600px" });
});
it("captures the first pointer immediately and commits its buffered release only after native hide", async () => {
  const f = fixture();
  f.client.connect({ status: "ready", instanceId: "native", browserControl: "native" });
  await flush();
  render(
    <>
      <ResizableNavigation client={f.client} kind="rail">
        <aside>功能</aside>
      </ResizableNavigation>
      <ChromeLayoutRecovery client={f.client} />
    </>,
  );
  const hide = deferred<() => void>();
  const release = vi.fn();
  f.browser.coverPresentation.mockReturnValueOnce(hide.promise);
  pointerEvents();
  const separator = screen.getByRole("separator", { name: "功能栏宽度" });
  separator.setPointerCapture = vi.fn();
  fireEvent.pointerDown(separator, { pointerId: 7, button: 0, clientX: 50 });
  expect(separator.setPointerCapture).toHaveBeenCalledExactlyOnceWith(7);
  expect(separator).toBeVisible();
  fireEvent.pointerMove(separator, { pointerId: 7, clientX: 187 });
  expect(f.client.getSnapshot().display.effective.railWidth).toBe(50);
  expect(f.client.getSnapshot().phase).toBe("preparing");
  fireEvent.pointerUp(separator, { pointerId: 7, clientX: 190 });
  expect(f.bridge.configureBrowserChrome).not.toHaveBeenCalled();
  await act(async () => {
    hide.resolve(release);
    await flush();
  });
  expect(f.client.getSnapshot()).toMatchObject({ phase: "idle", confirmed: { railWidth: 190 } });
  expect(f.bridge.configureBrowserChrome).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: /调整布局|完成布局调整|恢复原布局/ })).not.toBeInTheDocument();
});

it("uses viewport-coordinate widths even while the workbench is CSS-zoomed", () => {
  const f = fixture(420);
  act(() => {
    void f.client.set({ sidebarCollapsed: false });
  });
  render(
    <WorkbenchAppearance.Provider value={{ scale: 125, font: 15 }}>
      <ResizableNavigation client={f.client} kind="rail">
        <div>功能</div>
      </ResizableNavigation>
      <ResizableNavigation client={f.client} kind="sidebar">
        <div>列表</div>
      </ResizableNavigation>
    </WorkbenchAppearance.Provider>,
  );
  expect(f.client.getSnapshot().display.effective).toMatchObject({
    railWidth: 50,
    sidebarWidth: 370,
    workspaceHidden: true,
  });
  expect(document.querySelector(".chrome-rail")).toHaveStyle({ width: "40px" });
  expect(document.querySelector(".chrome-sidebar")).toHaveStyle({ width: "296px" });
});

it("quick release without movement recovers the native panel without writing a width", async () => {
  const f = fixture();
  f.client.connect({ status: "ready", instanceId: "native", browserControl: "native" });
  await flush();
  render(
    <ResizableNavigation client={f.client} kind="rail">
      <aside>功能</aside>
    </ResizableNavigation>,
  );
  pointerEvents();
  const separator = screen.getByRole("separator", { name: "功能栏宽度" });
  separator.setPointerCapture = vi.fn();
  const hide = deferred<() => void>();
  const release = vi.fn();
  f.browser.coverPresentation.mockReturnValueOnce(hide.promise);
  fireEvent.pointerDown(separator, { pointerId: 9, button: 0, clientX: 50 });
  fireEvent.pointerUp(separator, { pointerId: 9, clientX: 50 });
  await act(async () => {
    hide.resolve(release);
    await flush();
  });
  expect(f.client.presentationReady).toBe(true);
  expect(release).toHaveBeenCalledOnce();
  expect(f.bridge.configureBrowserChrome).not.toHaveBeenCalled();
});

it.each(["pointer cancel", "loss of capture", "blur", "page change after release"])(
  "drops the buffered native width on %s and safely restores presentation",
  async (ending) => {
    const f = fixture();
    f.client.connect({ status: "ready", instanceId: "native", browserControl: "native" });
    await flush();
    const frame = (scope: string) => (
      <ResizableNavigation client={f.client} kind="rail" scope={scope}>
        <aside>功能</aside>
      </ResizableNavigation>
    );
    const view = render(frame("browser"));
    pointerEvents();
    const separator = screen.getByRole("separator", { name: "功能栏宽度" });
    separator.setPointerCapture = vi.fn();
    separator.hasPointerCapture = vi.fn(() => true);
    separator.releasePointerCapture = vi.fn();
    const hide = deferred<() => void>();
    const release = vi.fn();
    f.browser.coverPresentation.mockReturnValueOnce(hide.promise);
    fireEvent.pointerDown(separator, { pointerId: 8, button: 0, clientX: 50 });
    fireEvent.pointerMove(separator, { pointerId: 8, clientX: 180 });
    if (ending === "pointer cancel") fireEvent.pointerCancel(separator, { pointerId: 8 });
    if (ending === "loss of capture") fireEvent.lostPointerCapture(separator, { pointerId: 8 });
    if (ending === "blur") fireEvent.blur(window);
    if (ending === "page change after release") {
      fireEvent.pointerUp(separator, { pointerId: 8, clientX: 180 });
      view.rerender(frame("resources"));
    }
    await act(async () => {
      hide.resolve(release);
      await flush();
    });
    expect(f.client.getSnapshot()).toMatchObject({ phase: "idle", confirmed: { railWidth: 50 } });
    expect(f.client.presentationReady).toBe(true);
    expect(f.bridge.configureBrowserChrome).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
    expect(separator.releasePointerCapture).toHaveBeenCalledWith(8);
  },
);

it("retains separator focus through native keyboard changes and offers recovery only for a failed cover", async () => {
  const f = fixture();
  f.client.connect({ status: "ready", instanceId: "native", browserControl: "native" });
  await flush();
  render(
    <>
      <ResizableNavigation client={f.client} kind="rail">
        <aside>功能</aside>
      </ResizableNavigation>
      <ChromeLayoutRecovery client={f.client} />
    </>,
  );
  const separator = screen.getByRole("separator", { name: "功能栏宽度" });
  separator.focus();
  const hide = deferred<() => void>();
  f.browser.coverPresentation.mockReturnValueOnce(hide.promise);
  fireEvent.keyDown(separator, { key: "ArrowRight" });
  expect(separator).toHaveFocus();
  expect(separator).toBeVisible();
  expect(f.bridge.configureBrowserChrome).not.toHaveBeenCalled();
  await act(async () => {
    hide.resolve(vi.fn());
    await flush();
  });
  expect(separator).toHaveFocus();
  expect(separator).toHaveAttribute("aria-valuenow", "160");
  f.browser.coverPresentation.mockRejectedValueOnce(Error("hide failed"));
  fireEvent.keyDown(separator, { key: "ArrowRight" });
  await act(flush);
  expect(screen.getByRole("alert")).toHaveTextContent("hide failed");
  expect(f.bridge.configureBrowserChrome).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "读取当前布局" }));
  await act(flush);
  expect(screen.queryByRole("button", { name: "读取当前布局" })).not.toBeInTheDocument();
  expect(f.bridge.configureBrowserChrome).toHaveBeenCalledOnce();
  expect(f.client.presentationReady).toBe(true);
});
