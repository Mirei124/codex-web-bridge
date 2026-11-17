import { createServer, type ServerResponse } from "node:http";
import { afterEach, it, expect, vi } from "vitest";
import { ServerConnection, serverOrigin } from "./index.js";
const id = "11111111-1111-4111-8111-111111111111",
  token = "private-connection-token";
const closes: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const close of closes.splice(0).reverse()) await close();
});
async function fixture(handler: (url: string, response: ServerResponse) => void) {
  const requests: Array<{
    url: string;
    instance: unknown;
    authorization: unknown;
    contentType: unknown;
    browserControl?: unknown;
  }> = [];
  const server = createServer((request, response) => {
    requests.push({
      url: request.url!,
      instance: request.headers["x-cwb-runtime-instance"],
      authorization: request.headers.authorization,
      browserControl: request.headers["x-cwb-local-browser-control"],
      contentType: request.headers["content-type"],
    });
    if (request.url === "/connection/identity") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ protocolVersion: 1, instanceId: id, role: "primary" }));
    } else handler(request.url!, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const connection = new ServerConnection({ origin: `http://127.0.0.1:${address.port}`, token });
  closes.push(async () => {
    connection.close();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });
  return { connection, requests };
}
it("accepts canonical HTTP and HTTPS origins including standard ports", () => {
  expect(serverOrigin("http://127.0.0.1:80")).toBe("http://127.0.0.1");
  expect(serverOrigin("https://example.test:443")).toBe("https://example.test");
  expect(serverOrigin("http://192.168.1.2:8080")).toBe("http://192.168.1.2:8080");
  for (const value of [
    "http://*",
    "http://*.example.test",
    "http://0.0.0.0:4",
    "http://[::]:4",
    "http://127.0.0.1:4/",
    "http://user@127.0.0.1:4",
    "http://127.0.0.1:4?x",
    "http://127.0.0.1:0",
  ])
    expect(() => serverOrigin(value)).toThrow();
});
it("pins instance for calls, keeps empty bodies untyped, rejects traversal and erases retained credentials on close", async () => {
  const f = await fixture((_url, r) => r.end("{}"));
  await f.connection.connect();
  for (const route of ["http://evil", "//evil", "/../bad", "/%2e%2e/bad", "/a\\b", "/%252e%252e/bad"])
    await expect(f.connection.call("GET", route)).rejects.toThrow();
  await f.connection.call("POST", "/empty");
  expect(f.requests.at(-1)).toMatchObject({ instance: id, contentType: undefined });
  f.connection.close();
  expect(JSON.stringify(f.connection)).not.toContain(token);
  await expect(f.connection.connect()).rejects.toThrow();
  expect(f.requests).toHaveLength(2);
});
it("keeps an actual lost write ACK unknown and never replays it", async () => {
  let writes = 0;
  const f = await fixture((_url, r) => {
    writes++;
    r.destroy();
  });
  await f.connection.connect();
  await expect(f.connection.call("POST", "/write", { id: "original" })).rejects.not.toHaveProperty("statusCode");
  expect(writes).toBe(1);
});
it("cancels close during held JSON and never accepts a late result", async () => {
  let held: ServerResponse | undefined;
  const f = await fixture((_url, r) => {
    held = r;
    r.writeHead(200, { "content-type": "application/json" });
    r.write("{");
  });
  await f.connection.connect();
  const pending = f.connection.call("POST", "/held");
  await vi.waitFor(() => expect(held).toBeDefined());
  f.connection.close();
  held!.end("}");
  await expect(pending).rejects.not.toHaveProperty("statusCode");
  expect(f.connection.getState().phase).toBe("closed");
});
it("normalizes split CRLF SSE frames and retains the pinned instance", async () => {
  const f = await fixture((_url, r) => {
    r.writeHead(200, { "content-type": "text/event-stream" });
    r.write('data: {"sequence":1,"event":{"type":"agent.created","agent":{"id":"a","engine":"codex"}}}\r');
    setTimeout(() => r.write("\n\r\n"), 10);
  });
  await f.connection.connect();
  const events: unknown[] = [];
  const stop = f.connection.events(0, (event) => events.push(event));
  await vi.waitFor(() => expect(events).toHaveLength(1));
  expect(f.requests.at(-1)?.instance).toBe(id);
  vi.useFakeTimers();
  await vi.advanceTimersByTimeAsync(31000);
  expect(f.connection.getState().phase).toBe("connected");
  expect(f.requests.filter((r) => r.url.startsWith("/events/stream"))).toHaveLength(1);
  stop();
  vi.useRealTimers();
});
it("latches instance mismatch instead of rebinding or making another request", async () => {
  const f = await fixture((_url, r) => {
    r.writeHead(409, { "content-type": "application/json" });
    r.end(JSON.stringify({ code: "INSTANCE_MISMATCH" }));
  });
  await f.connection.connect();
  await expect(f.connection.call("POST", "/write")).rejects.toMatchObject({ statusCode: 409 });
  await expect(f.connection.connect()).rejects.toThrow();
  expect(f.connection.getState().phase).toBe("mismatch");
  expect(f.requests).toHaveLength(2);
});

it("times out a held JSON body after headers while a long-lived SSE has only a first-header deadline", async () => {
  vi.useFakeTimers();
  let signal: AbortSignal | undefined;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
    if (String(_input).endsWith("/connection/identity"))
      return new Response(JSON.stringify({ protocolVersion: 1, instanceId: id, role: "primary" }));
    signal = init!.signal as AbortSignal;
    return new Response(
      new ReadableStream({
        start(controller) {
          signal!.addEventListener("abort", () => controller.error(new Error("aborted")), { once: true });
        },
      }),
      { headers: { "content-type": "application/json" } },
    );
  });
  const connection = new ServerConnection({ origin: "http://127.0.0.1:81", token });
  try {
    await connection.connect();
    const pending = connection.call("GET", "/held");
    const observed = pending.catch((error) => error);
    await Promise.resolve();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(30001);
    expect((await observed).statusCode).toBeUndefined();
    const stop = connection.events(0, () => {});
    await vi.advanceTimersByTimeAsync(1);
    const streamSignal = signal!;
    await vi.advanceTimersByTimeAsync(30001);
    expect(streamSignal.aborted).toBe(false);
    stop();
    expect(streamSignal.aborted).toBe(true);
  } finally {
    connection.close();
  }
});

it("reconnects a broken SSE only after identity recheck and preserves its original cursor", async () => {
  let opened = 0;
  const f = await fixture((_url, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    opened++;
    response.write(
      `data: ${JSON.stringify({ sequence: opened, event: { type: "agent.created", agent: { id: "a", engine: "codex" } } })}\n\n`,
    );
    if (opened === 1) response.end();
  });
  await f.connection.connect();
  const events: number[] = [];
  const stop = f.connection.events(0, (event) => events.push(event.sequence));
  await vi.waitFor(() => expect(events).toEqual([1, 2]), { timeout: 2000 });
  stop();
  const streams = f.requests.filter((r) => r.url.startsWith("/events/stream"));
  expect(streams.map((r) => r.url)).toEqual(["/events/stream?after=0", "/events/stream?after=1"]);
  expect(f.requests.filter((r) => r.url === "/connection/identity")).toHaveLength(2);
  expect(f.requests.slice(1).every((r) => r.instance === id)).toBe(true);
});

it("releases an idle SSE response on close without waiting for remote body bytes", async () => {
  const cancelled = vi.fn();
  let release = () => {};
  const response = new Response(
    new ReadableStream({
      start(controller) {
        release = () => controller.close();
      },
      cancel: cancelled,
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
  // A fetch adapter is permitted to deliver headers without waking its body reader
  // on abort. Closing our connection must release that held response directly.
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(JSON.stringify({ protocolVersion: 1, instanceId: id, role: "primary" })))
    .mockResolvedValueOnce(response);
  const connection = new ServerConnection({ origin: "http://127.0.0.1:81", token });
  try {
    await connection.connect();
    connection.events(0, () => {
      throw Error("An idle stream has no business events");
    });
    await vi.waitFor(() => expect(response.body!.locked).toBe(true));
    connection.close();
    await vi.waitFor(() => expect(cancelled).toHaveBeenCalledOnce(), { timeout: 100, interval: 10 });
    expect(connection.getState().phase).toBe("closed");
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally {
    connection.close();
    if (!cancelled.mock.calls.length) release();
  }
});

it("sends the private browser proof only on fixed owned-local human-control paths", async () => {
  const capability = "b".repeat(43),
    f = await fixture((_url, response) => response.end("{}"));
  await f.connection.connect();
  await expect(f.connection.postLocalBrowserControl("/resources/skills", {}, capability)).rejects.toMatchObject({
    statusCode: 403,
  });
  await f.connection.postLocalBrowserControl(
    "/browsers/agents/a/takeovers",
    { id: "take", expectedRevision: 1, expectedLeaseId: "lease" },
    capability,
  );
  await f.connection.call("GET", "/snapshot");
  await f.connection.postLocalBrowserControl(
    "/browsers/agents/a/human-sessions/control",
    { action: "open", sessionId: "manual", expectedRevision: 1 },
    capability,
  );
  await expect(
    f.connection.postLocalBrowserControl("/browsers/agents/a/human-sessions/other", {}, capability),
  ).rejects.toMatchObject({ statusCode: 403 });
  expect(f.requests.map((value) => value.browserControl)).toEqual([undefined, capability, undefined, capability]);
});
