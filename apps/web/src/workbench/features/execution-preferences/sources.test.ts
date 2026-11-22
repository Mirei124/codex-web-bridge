import { expect, it, vi } from "vitest";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { ExecutionPreferencesSources } from "./sources";
import { DevicesClient } from "../devices/client";
import { deferred } from "../../test-bridge";

it("fences an in-flight primary write across instance changes and retains its proof", async () => {
  const saved = deferred<void>();
  const bridge = {
    saveConversationExecutionPreferences: vi.fn(async () => {
      await saved.promise;
      throw Object.assign(Error("late rejection"), { statusCode: 409 });
    }),
  } as unknown as DesktopBridge;
  const sources = new ExecutionPreferencesSources(bridge, new DevicesClient(bridge));
  sources.connectPrimary({ status: "ready", instanceId: "a" });
  const client = sources.get({ kind: "primary", instanceId: "a", label: "A" });
  client.begin("c", "codex", { revision: 0, model: null, reasoningEffort: null });
  client.change("c", { model: "custom/model" });
  const pending = client.apply("c");
  const proof = client.getState().drafts.get("c")!.pending;
  sources.connectPrimary({ status: "ready", instanceId: "b" });
  saved.resolve();
  await pending;
  expect(client.getState().drafts.get("c")).toMatchObject({ busy: false, status: "unknown", pending: proof });
  expect(bridge.saveConversationExecutionPreferences).toHaveBeenCalledOnce();
});

it("disables remote sources when their primary transport goes offline despite cached connected states", () => {
  const bridge = {} as DesktopBridge;
  const devices = new DevicesClient(bridge);
  vi.spyOn(devices, "getSnapshot").mockReturnValue({
    ...devices.getSnapshot(),
    states: { h: { hostId: "h", phase: "connected", runtime: { instanceId: "remote" } as never } },
  });
  const sources = new ExecutionPreferencesSources(bridge, devices);
  sources.connectPrimary({ status: "ready", instanceId: "primary" });
  const client = sources.get({ kind: "remote", hostId: "h", instanceId: "remote", label: "Remote" });
  expect(client.getState().connected).toBe(true);
  sources.connectPrimary({ status: "failed", instanceId: "primary" });
  expect(client.getState().connected).toBe(false);
});
