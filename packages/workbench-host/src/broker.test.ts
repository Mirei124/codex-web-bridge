import { it, expect, vi } from "vitest";
import { WorkbenchApiClient } from "./api-client.js";
import { createWorkbenchBroker } from "./broker.js";
import type { DesktopState } from "@cwb/desktop-contracts";
class Host extends WorkbenchApiClient {
  request = vi.fn(async (_method: string, path: string, body?: unknown): Promise<unknown> => {
    if (path === "/directories/select") return { instanceId: "instance-a", path: "/server" };
    return body ?? {};
  });
  state(): DesktopState {
    return { status: "ready", ownership: "attached", instanceId: "instance-a" };
  }
  protected async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    return (await this.request(method, path, body)) as T;
  }
}
it("isolates each broker's directory authorization and disposes all session state listeners", async () => {
  const host = new Host(),
    a = createWorkbenchBroker({ host, quit: vi.fn() }),
    b = createWorkbenchBroker({ host, quit: vi.fn() });
  expect(host.listenerCount("state")).toBe(4);
  const run = (broker: typeof a, channel: string, value?: unknown) =>
    Promise.resolve().then(() => broker.actions.get("workbench:" + channel)!(value));
  try {
    await run(a, "select-primary-source", { purpose: "cwd", path: "/server" });
    const input = { id: "conversation", agentId: "agent", cwd: "/server" };
    await expect(run(b, "create-conversation", input)).rejects.toMatchObject({ statusCode: 400 });
    expect(host.request).toHaveBeenCalledTimes(1);
    await run(a, "create-conversation", input);
    expect(host.request).toHaveBeenLastCalledWith("POST", "/conversations", expect.objectContaining(input));
    await expect(run(a, "choose-directory")).rejects.toMatchObject({ statusCode: 400 });
    expect(a.actions.has("workbench:primary-source-request")).toBe(false);
    a.close();
    expect(host.listenerCount("state")).toBe(2);
    expect(a.actions.size).toBe(0);
  } finally {
    a.close();
    b.close();
  }
  expect(host.listenerCount("state")).toBe(0);
});
it("keeps unknown upstream failures unknown and rejects invalid input before dispatch", async () => {
  const host = new Host(),
    broker = createWorkbenchBroker({ host, quit: vi.fn() });
  const action = broker.actions.get("workbench:create-agent")!;
  try {
    expect(() => action({ id: "agent", name: "Agent", engine: "codex", url: "http://untrusted" })).toThrow(
      expect.objectContaining({ statusCode: 400 }),
    );
    expect(host.request).not.toHaveBeenCalled();
    host.request.mockRejectedValueOnce(Error("transport lost"));
    await expect(action({ id: "agent", name: "Agent", engine: "codex" })).rejects.not.toHaveProperty("statusCode");
  } finally {
    broker.close();
  }
});
