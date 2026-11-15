import { createServer } from "node:http";
import { expect, it, vi } from "vitest";
import { RuntimeHost } from "./runtime-host.js";
it("disconnects an attached client without stopping its independent Server or browser, clears credentials and refuses reuse", async () => {
  const requests: Array<{ method: string; url: string }> = [],
    streams = new Set<import("node:http").ServerResponse>(),
    browser = { close: vi.fn(async () => {}) },
    token = "attached-private-test-token",
    instanceId = "11111111-1111-4111-8111-111111111111";
  const server = createServer((request, response) => {
    requests.push({ method: request.method!, url: request.url! });
    expect(request.headers.authorization).toBe(`Bearer ${token}`);
    if (request.url === "/events/stream?after=0") {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(": ready\n\n");
      streams.add(response);
      response.on("close", () => streams.delete(response));
      return;
    }
    response.setHeader("content-type", "application/json");
    response.end(
      JSON.stringify(
        request.url === "/connection/identity"
          ? { protocolVersion: 1, instanceId, role: "primary" }
          : { healthy: true, closing: false, agents: [], conversations: [], executions: [], pending: [], sequence: 0 },
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const attach = RuntimeHost.attach as unknown as (input: {
    origin: string;
    token: string;
    browserHost: typeof browser;
  }) => RuntimeHost;
  const host = attach({ origin, token, browserHost: browser });
  try {
    await host.start();
    expect(host.state()).toMatchObject({ status: "ready", ownership: "attached", instanceId });
    await vi.waitFor(() => expect(streams.size).toBe(1));
    await host.stop();
    await vi.waitFor(() => expect(streams.size).toBe(0));
    expect(browser.close).not.toHaveBeenCalled();
    expect(requests.every((request) => request.method === "GET")).toBe(true);
    expect(JSON.stringify(host)).not.toContain(token);
    await expect(host.start()).rejects.toThrow();
    const response = await fetch(origin + "/health", { headers: { authorization: `Bearer ${token}` } });
    expect(response.ok).toBe(true);
  } finally {
    await host.stop();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
