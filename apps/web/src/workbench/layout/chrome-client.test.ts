import { expect, it, vi } from "vitest";
import { canonicalBrowserChrome, defaultBrowserChrome, type DesktopBridge } from "@cwb/desktop-contracts";
import type { BrowserClient } from "../features/browser/client";
import { deferred, flush } from "../test-bridge";
import { ChromeLayoutClient } from "./chrome-client";
const viewport = { width: 1280, height: 800, zoom: 1 };
function fixture() {
  let native = canonicalBrowserChrome(defaultBrowserChrome, viewport, 1);
  const release = vi.fn(),
    browser = {
      hasPanel: true,
      setChromeGeneration: vi.fn(),
      coverPresentation: vi.fn<BrowserClient["coverPresentation"]>(async () => release),
    };
  const bridge = {
    readBrowserChromeLayout: vi.fn(async () => native),
    configureBrowserChrome: vi.fn<DesktopBridge["configureBrowserChrome"]>(async (input) => ({
      requestId: input.requestId,
      layout: (native = canonicalBrowserChrome(
        input.preferences,
        viewport,
        input.expectedGeneration + 1,
        input.sidebarVisible,
      )),
    })),
  };
  const client = new ChromeLayoutClient(
    bridge as unknown as DesktopBridge,
    browser as unknown as BrowserClient,
    () => viewport,
    async () => {},
  );
  return {
    client,
    bridge,
    browser,
    release,
    setNative: (generation: number) => (native = canonicalBrowserChrome(defaultBrowserChrome, viewport, generation)),
  };
}
async function connected(f: ReturnType<typeof fixture>) {
  f.client.connect({ status: "ready", instanceId: "native", browserControl: "native" });
  await flush();
}
it("buffers the original native gesture until hide ACK and commits only on release", async () => {
  const f = fixture();
  await connected(f);
  f.release.mockClear();
  const cover = deferred<() => void>();
  f.browser.coverPresentation.mockReturnValue(cover.promise);
  const drag = f.client.startDrag()!;
  expect(drag.active()).toBe(true);
  expect(f.client.getSnapshot().phase).toBe("preparing");
  drag.change({ railWidth: 180 });
  expect(f.client.getSnapshot().display.effective.railWidth).toBe(50);
  cover.resolve(f.release);
  await flush();
  expect(f.client.getSnapshot().draft.railWidth).toBe(180);
  expect(f.client.getSnapshot().confirmed.railWidth).toBe(50);
  drag.end();
  await flush();
  expect(f.client.getSnapshot().confirmed.railWidth).toBe(180);
  expect(f.release).toHaveBeenCalledOnce();
  expect(f.bridge.configureBrowserChrome).toHaveBeenCalledWith(
    expect.objectContaining({ expectedGeneration: 1, preferences: expect.objectContaining({ railWidth: 180 }) }),
  );
});
it("failed CAS retains cover and confirmed geometry, then authoritative read safely exits without replay", async () => {
  const f = fixture();
  await connected(f);
  await f.client.begin();
  f.client.change({ railWidth: 180 });
  f.bridge.configureBrowserChrome.mockRejectedValueOnce(Object.assign(Error("CAS"), { statusCode: 409 }));
  f.release.mockClear();
  await f.client.finish();
  expect(f.client.getSnapshot()).toMatchObject({
    phase: "error",
    confirmed: { railWidth: 50 },
    draft: { railWidth: 180 },
  });
  expect(f.release).not.toHaveBeenCalled();
  await f.client.refresh();
  expect(f.bridge.configureBrowserChrome).toHaveBeenCalledOnce();
  expect(f.client.getSnapshot().phase).toBe("idle");
  expect(f.client.getSnapshot().confirmed.railWidth).toBe(50);
  expect(f.release).toHaveBeenCalledOnce();
});
it("late ACK cannot replace a new source", async () => {
  const f = fixture();
  await connected(f);
  await f.client.begin();
  f.client.change({ railWidth: 180 });
  const ack = deferred<Awaited<ReturnType<DesktopBridge["configureBrowserChrome"]>>>();
  f.bridge.configureBrowserChrome.mockReturnValueOnce(ack.promise);
  const saving = f.client.finish();
  await flush();
  const input = f.bridge.configureBrowserChrome.mock.calls[0]![0];
  f.client.connect({ status: "ready", instanceId: "other", browserControl: "native" });
  await flush();
  ack.resolve({ requestId: input.requestId, layout: canonicalBrowserChrome(input.preferences, viewport, 2) });
  await saving;
  expect(f.client.getSnapshot().confirmed.railWidth).toBe(50);
});
it("window changes fence a saved ACK and replace the preview with the authoritative read", async () => {
  const f = fixture();
  await connected(f);
  await f.client.begin();
  f.client.change({ railWidth: 180 });
  const ack = deferred<Awaited<ReturnType<DesktopBridge["configureBrowserChrome"]>>>();
  f.bridge.configureBrowserChrome.mockReturnValueOnce(ack.promise);
  const saving = f.client.finish();
  await flush();
  const input = f.bridge.configureBrowserChrome.mock.calls[0]![0];
  f.setNative(3);
  const refreshing = f.client.refresh();
  ack.resolve({ requestId: input.requestId, layout: canonicalBrowserChrome(input.preferences, viewport, 2) });
  await Promise.all([saving, refreshing]);
  expect(f.client.getSnapshot()).toMatchObject({
    phase: "idle",
    confirmed: { railWidth: 50 },
    draft: { railWidth: 50 },
  });
  expect(f.bridge.configureBrowserChrome).toHaveBeenCalledOnce();
});
it("pure DOM resize never invokes a native or Server method", async () => {
  const f = fixture();
  f.client.connect({ status: "ready", instanceId: "dashboard" });
  const drag = f.client.startDrag()!;
  drag.change({ railWidth: 180 });
  drag.end();
  await flush();
  expect(f.client.getSnapshot().confirmed.railWidth).toBe(180);
  expect(f.bridge.readBrowserChromeLayout).not.toHaveBeenCalled();
  expect(f.browser.coverPresentation).not.toHaveBeenCalled();
});

it("a failed cover can be retried instead of retaining a rejected flight", async () => {
  const f = fixture();
  await connected(f);
  f.browser.coverPresentation.mockRejectedValueOnce(Error("hide failed"));
  expect(await f.client.begin()).toBe(false);
  expect(f.client.getSnapshot().phase).toBe("error");
  await f.client.refresh();
  expect(f.client.getSnapshot().phase).toBe("idle");
  expect(f.browser.coverPresentation).toHaveBeenCalledTimes(3);
});
it("consecutive window/zoom reads restore presentation without inventing a user editing intent", async () => {
  const f = fixture();
  await connected(f);
  f.release.mockClear();
  const read = deferred<ReturnType<typeof canonicalBrowserChrome>>();
  f.bridge.readBrowserChromeLayout.mockReturnValueOnce(read.promise);
  const old = f.client.refresh();
  await flush();
  f.setNative(3);
  await f.client.refresh();
  read.resolve(canonicalBrowserChrome(defaultBrowserChrome, viewport, 2));
  await old;
  expect(f.client.getSnapshot().phase).toBe("idle");
  expect(f.client.getSnapshot().display.generation).toBe(3);
  expect(f.release).toHaveBeenCalledOnce();
  expect(f.bridge.configureBrowserChrome).not.toHaveBeenCalled();
});
it("native DOM dragging installs a cover before editing so entering a browser route cannot bypass it", async () => {
  const f = fixture();
  await connected(f);
  f.browser.hasPanel = false;
  const cover = deferred<() => void>();
  f.browser.coverPresentation.mockReturnValueOnce(cover.promise);
  const drag = f.client.startDrag()!;
  expect(drag.active()).toBe(true);
  expect(f.browser.coverPresentation).toHaveBeenCalledTimes(2);
  expect(f.client.presentationReady).toBe(false);
  f.browser.hasPanel = true;
  drag.change({ railWidth: 180 });
  expect(f.client.presentationReady).toBe(false);
  cover.resolve(f.release);
  drag.end();
  await flush();
  expect(f.client.presentationReady).toBe(true);
});
it("disposing invalidates a pending ACK and same-marker remount initializes again", async () => {
  const f = fixture();
  await connected(f);
  await f.client.begin();
  f.client.change({ railWidth: 180 });
  const ack = deferred<Awaited<ReturnType<DesktopBridge["configureBrowserChrome"]>>>();
  f.bridge.configureBrowserChrome.mockReturnValueOnce(ack.promise);
  const saving = f.client.finish();
  await flush();
  const input = f.bridge.configureBrowserChrome.mock.calls[0]![0];
  f.client.dispose();
  ack.resolve({ requestId: input.requestId, layout: canonicalBrowserChrome(input.preferences, viewport, 2) });
  await saving;
  expect(f.client.getSnapshot()).toMatchObject({ native: false, confirmed: { railWidth: 50 } });
  const reads = f.bridge.readBrowserChromeLayout.mock.calls.length;
  await connected(f);
  expect(f.bridge.readBrowserChromeLayout.mock.calls.length).toBeGreaterThan(reads);
  expect(f.client.presentationReady).toBe(true);
});
it("changes sidebar presentation without overwriting user collapsed or width preferences", async () => {
  const f = fixture();
  await connected(f);
  f.client.setSidebarVisible(false);
  await flush();
  expect(f.client.getSnapshot().display.effective.sidebarWidth).toBe(0);
  expect(f.client.getSnapshot().confirmed.sidebarWidth).toBe(228);
  expect(f.client.getSnapshot().confirmed.sidebarCollapsed).toBe(false);
  f.client.setSidebarVisible(true);
  await flush();
  expect(f.client.getSnapshot().display.effective.sidebarWidth).toBe(228);
  expect(f.client.getSnapshot().phase).toBe("idle");
});
it("coalesces a fast return while the previous mode CAS committed but its ACK is delayed", async () => {
  const f = fixture();
  await connected(f);
  const ack = deferred<Awaited<ReturnType<DesktopBridge["configureBrowserChrome"]>>>();
  const applied = canonicalBrowserChrome(defaultBrowserChrome, viewport, 2, false);
  f.bridge.configureBrowserChrome.mockImplementationOnce(async (input) => {
    f.bridge.readBrowserChromeLayout.mockResolvedValue(applied);
    return ack.promise;
  });
  f.client.setSidebarVisible(false);
  await flush();
  f.client.setSidebarVisible(true);
  await flush();
  expect(f.bridge.configureBrowserChrome).toHaveBeenCalledTimes(1);
  ack.resolve({ requestId: f.bridge.configureBrowserChrome.mock.calls[0]![0].requestId, layout: applied });
  await flush();
  expect(f.bridge.configureBrowserChrome).toHaveBeenCalledTimes(2);
  expect(f.bridge.configureBrowserChrome.mock.calls[1]![0]).toMatchObject({
    expectedGeneration: 2,
    sidebarVisible: true,
  });
  expect(f.client.getSnapshot().phase).toBe("idle");
  expect(f.client.getSnapshot().display.effective.sidebarWidth).toBe(228);
});
it("discards a drag on a sidebar presentation change before sending its widths", async () => {
  const f = fixture();
  await connected(f);
  const drag = f.client.startDrag()!;
  drag.change({ railWidth: 180, sidebarWidth: 400 });
  await flush();
  expect(f.client.getSnapshot().draft).toMatchObject({ railWidth: 180, sidebarWidth: 400 });
  f.client.setSidebarVisible(false);
  await flush();
  expect(drag.active()).toBe(false);
  drag.end();
  expect(f.client.getSnapshot()).toMatchObject({ phase: "idle", confirmed: { railWidth: 50, sidebarWidth: 228 } });
  expect(f.client.getSnapshot().display.effective.sidebarWidth).toBe(0);
  expect(f.bridge.configureBrowserChrome).toHaveBeenCalledOnce();
});

it("applies a standalone keyboard change through a single automatic covered write", async () => {
  const f = fixture();
  await connected(f);
  f.release.mockClear();
  await f.client.set({ railWidth: 160 });
  expect(f.client.getSnapshot()).toMatchObject({ phase: "idle", confirmed: { railWidth: 160 } });
  expect(f.bridge.configureBrowserChrome).toHaveBeenCalledOnce();
  expect(f.client.presentationReady).toBe(true);
  expect(f.release).toHaveBeenCalledOnce();
});

it("releases a late cover after switching instances without applying its buffered pointer", async () => {
  const f = fixture();
  await connected(f);
  const pending = deferred<() => void>();
  const lateRelease = vi.fn();
  f.browser.coverPresentation.mockReturnValueOnce(pending.promise);
  const drag = f.client.startDrag()!;
  drag.change({ railWidth: 180 });
  drag.end();
  f.client.connect({ status: "ready", instanceId: "other", browserControl: "native" });
  await flush();
  pending.resolve(lateRelease);
  await flush();
  expect(drag.active()).toBe(false);
  expect(f.client.presentationReady).toBe(true);
  expect(f.client.getSnapshot().confirmed.railWidth).toBe(50);
  expect(f.bridge.configureBrowserChrome).not.toHaveBeenCalled();
  expect(lateRelease).toHaveBeenCalledOnce();
});
