import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { canonicalBrowserChrome, defaultBrowserChrome, type DesktopBridge } from "@cwb/desktop-contracts";
import { WorkbenchAppearance } from "../components/appearance";
import { ChromeLayoutClient } from "./chrome-client";
import { ChromeLayoutControls, ResizableNavigation } from "./resizable-navigation";
import type { BrowserClient } from "../features/browser/client";
import { deferred, flush } from "../test-bridge";
afterEach(cleanup);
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
      <ResizableNavigation client={f.client} kind="rail" browserMode={false}>
        <aside id="workbench-functions">功能</aside>
      </ResizableNavigation>
      <ResizableNavigation client={f.client} kind="sidebar" browserMode={false}>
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
    <ResizableNavigation client={f.client} kind="sidebar" browserMode={false}>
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
it("the actual pointer start handler blocks mutation before hide and never reports a failed hide as hidden", async () => {
  const f = fixture();
  f.client.connect({ status: "ready", instanceId: "native", browserControl: "native" });
  await flush();
  render(
    <>
      <ResizableNavigation client={f.client} kind="rail" browserMode>
        <aside>功能</aside>
      </ResizableNavigation>
      <ChromeLayoutControls client={f.client} browserMode />
    </>,
  );
  const hide = deferred<() => void>();
  f.browser.coverPresentation.mockReturnValueOnce(hide.promise);
  vi.stubGlobal("PointerEvent", MouseEvent);
  const separator = screen.getByRole("separator", { name: "功能栏宽度" });
  fireEvent.pointerDown(separator, { button: 0, clientX: 50, clientY: 30 });
  fireEvent.pointerMove(separator, { clientX: 190, clientY: 30 });
  vi.unstubAllGlobals();
  expect(f.client.getSnapshot().display.effective.railWidth).toBe(50);
  expect(f.client.getSnapshot().phase).toBe("preparing");
  hide.resolve(() => {});
  await act(async () => {
    await flush();
  });
  expect(f.client.getSnapshot().phase).toBe("editing");
  await act(async () => {
    await f.client.finish(true);
  });
  f.browser.coverPresentation.mockRejectedValueOnce(Error("hide failed"));
  await act(async () => {
    await f.client.begin();
  });
  expect(screen.queryByText("网页已隐藏，可拖动边界。")).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("hide failed");
});

it("uses viewport-coordinate widths even while the workbench is CSS-zoomed", () => {
  const f = fixture(420);
  act(() => {
    void f.client.set({ sidebarCollapsed: false });
  });
  render(
    <WorkbenchAppearance.Provider value={{ scale: 125, font: 15 }}>
      <ResizableNavigation client={f.client} kind="rail" browserMode={false}>
        <div>功能</div>
      </ResizableNavigation>
      <ResizableNavigation client={f.client} kind="sidebar" browserMode={false}>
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
