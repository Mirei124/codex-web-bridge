import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { ScopedCdp, type PageDebugger } from "./scoped-cdp.js";

class Debugger extends EventEmitter {
  attached = false;
  attach() {
    this.attached = true;
  }
  detach() {
    this.attached = false;
    this.emit("detach");
  }
  isAttached() {
    return this.attached;
  }
  sendCommand = vi.fn(async (method: string, _params?: unknown, _session?: string): Promise<unknown> => {
    if (method === "Target.getTargetInfo")
      return { targetInfo: { targetId: "owned", type: "page", url: "about:blank" } };
    if (method === "Browser.getVersion") return { product: "Chrome/actual", protocolVersion: "1.3" };
    return {};
  });
}
const opened: ScopedCdp[] = [];
afterEach(async () => {
  for (const transport of opened.splice(0)) await transport.close();
});
async function fixture() {
  const debugger_ = new Debugger();
  const transport = new ScopedCdp(debugger_ as unknown as PageDebugger);
  opened.push(transport);
  await transport.start();
  const socket = new WebSocket(transport.endpoint);
  const events: any[] = [];
  let id = 0;
  socket.on("message", (raw) => events.push(JSON.parse(raw.toString())));
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  const call = (method: string, params = {}, sessionId?: string) =>
    new Promise<any>((resolve, reject) => {
      const requestId = ++id;
      const timer = setTimeout(() => reject(Error("missing response")), 1000);
      const listener = (raw: Buffer) => {
        const reply = JSON.parse(raw.toString());
        if (reply.id === requestId) {
          clearTimeout(timer);
          socket.off("message", listener);
          resolve(reply);
        }
      };
      socket.on("message", listener);
      socket.send(JSON.stringify({ id: requestId, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  return { transport, debugger_, socket, events, call };
}

describe("scoped CDP ownership and lifecycle", () => {
  it("uses actual engine metadata and rejects arbitrary targets/sessions without dispatch", async () => {
    const { call, debugger_ } = await fixture();
    expect((await call("Browser.getVersion")).result.product).toBe("Chrome/actual");
    expect((await call("Target.getTargets")).result.targetInfos.map((target: any) => target.targetId)).toEqual([
      "owned",
    ]);
    expect((await call("Target.attachToTarget", { targetId: "workbench" })).error).toBeDefined();
    expect((await call("Runtime.evaluate", { expression: "1" }, "foreign")).error).toBeDefined();
    expect((await call("Browser.close")).error).toBeDefined();
    expect(debugger_.sendCommand.mock.calls.map((call) => call[0])).toEqual([
      "Target.getTargetInfo",
      "Browser.getVersion",
    ]);
  });

  it("buffers only live proven descendants, activates once, and routes the actual child session", async () => {
    const { call, transport, debugger_, events } = await fixture();
    const root = (await call("Target.attachToTarget", { targetId: "owned" })).result.sessionId;
    const child = (sessionId: string, parent = "") =>
      debugger_.emit(
        "message",
        {},
        "Target.attachedToTarget",
        {
          sessionId,
          targetInfo: { targetId: `target-${sessionId}`, type: "iframe" },
          waitingForDebugger: false,
        },
        parent,
      );
    child("gone");
    debugger_.emit("message", {}, "Target.detachedFromTarget", { sessionId: "gone" }, "");
    child("live");
    child("unproven", "foreign");
    transport.activate(transport.generation);
    transport.activate(transport.generation);
    await call("Runtime.evaluate", { expression: "1" }, "live");
    expect(
      events.filter((event) => event.method === "Target.attachedToTarget").map((event) => event.params.sessionId),
    ).toEqual([root, "live"]);
    expect(debugger_.sendCommand).toHaveBeenLastCalledWith("Runtime.evaluate", { expression: "1" }, "live");
    expect((await call("DOM.setFileInputFiles", {}, root)).error).toBeDefined();
    await call("Page.setInterceptFileChooserDialog", { enabled: false }, root);
    expect(debugger_.sendCommand).toHaveBeenLastCalledWith(
      "Page.setInterceptFileChooserDialog",
      { enabled: true },
      undefined,
    );
  });

  it("fences on unexpected socket loss, rejects old generations and does not reconnect", async () => {
    const { transport, socket } = await fixture();
    const endpoint = transport.endpoint;
    transport.activate(transport.generation);
    socket.close();
    await vi.waitFor(() => expect(transport.isFenced).toBe(true));
    expect(() => transport.assertGeneration(transport.generation)).toThrow();
    const retry = new WebSocket(endpoint);
    await new Promise<void>((resolve) => {
      retry.once("error", () => resolve());
    });
  });

  it("bounds in-flight requests and fences excessive descendants", async () => {
    const { transport, debugger_ } = await fixture();
    for (let i = 0; i < 65; i++)
      debugger_.emit("message", {}, "Target.attachedToTarget", {
        sessionId: `s${i}`,
        targetInfo: { targetId: `t${i}`, type: "iframe" },
      });
    expect(transport.isFenced).toBe(true);
  });

  it("propagates explicit detach failure and permits cleanup retry", async () => {
    const { transport, debugger_ } = await fixture();
    const detach = debugger_.detach.bind(debugger_);
    debugger_.detach = () => {
      throw Error("detach failed");
    };
    await expect(transport.close()).rejects.toThrow("detach failed");
    expect(transport.isFenced).toBe(true);
    debugger_.detach = detach;
    await transport.close();
    expect(debugger_.isAttached()).toBe(false);
  });
  it("does not open a listener when metadata arrives after explicit close", async () => {
    const debugger_ = new Debugger();
    let complete!: (value: unknown) => void;
    debugger_.sendCommand.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const transport = new ScopedCdp(debugger_ as unknown as PageDebugger);
    opened.push(transport);
    const starting = transport.start();
    const rejected = expect(starting).rejects.toThrow();
    await transport.close();
    complete({ targetInfo: { targetId: "late", type: "page" } });
    await rejected;
    expect(() => transport.endpoint).toThrow();
    expect(debugger_.sendCommand).toHaveBeenCalledTimes(1);
    expect(debugger_.isAttached()).toBe(false);
  });
  it("fences excessive pending debugger operations instead of accumulating unbounded promises", async () => {
    const { transport, debugger_, call, socket } = await fixture();
    const root = (await call("Target.attachToTarget", { targetId: "owned" })).result.sessionId;
    transport.activate(transport.generation);
    const releases: ((value: unknown) => void)[] = [];
    debugger_.sendCommand.mockImplementation(() => new Promise((resolve) => releases.push(resolve)));
    for (let i = 0; i < 33; i++)
      socket.send(
        JSON.stringify({ id: 100 + i, method: "Runtime.evaluate", params: { expression: "1" }, sessionId: root }),
      );
    await vi.waitFor(() => expect(transport.isFenced).toBe(true));
    expect(releases).toHaveLength(32);
    releases.forEach((release) => release({}));
  });
});
it("acknowledges bringToFront without changing native workbench focus", async () => {
  const { call, debugger_ } = await fixture();
  const root = (await call("Target.attachToTarget", { targetId: "owned" })).result.sessionId;
  expect((await call("Page.bringToFront", {}, root)).result).toEqual({});
  expect(debugger_.sendCommand.mock.calls.some((call) => call[0] === "Page.bringToFront")).toBe(false);
});
it("keeps activation owned by main while validating CLI focus emulation session and exact parameters", async () => {
  const { call, debugger_ } = await fixture();
  const root = (await call("Target.attachToTarget", { targetId: "owned" })).result.sessionId;
  expect((await call("Emulation.setFocusEmulationEnabled", { enabled: false }, root)).result).toEqual({});
  expect((await call("Emulation.setFocusEmulationEnabled", { enabled: true }, "other-page")).error).toBeDefined();
  expect(
    (await call("Emulation.setFocusEmulationEnabled", { enabled: true, targetId: "other" }, root)).error,
  ).toBeDefined();
  expect((await call("Emulation.setFocusEmulationEnabled", { enabled: "true" }, root)).error).toBeDefined();
  expect((await call("Emulation.setDeviceMetricsOverride", {}, root)).error).toBeDefined();
  expect(debugger_.sendCommand.mock.calls.some((call) => call[0] === "Emulation.setFocusEmulationEnabled")).toBe(false);
});
