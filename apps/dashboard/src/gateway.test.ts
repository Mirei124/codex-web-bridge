import { createServer, request, type ServerResponse } from "node:http";
import { connect } from "node:net";
import { randomUUID } from "node:crypto";
import { it, expect, vi } from "vitest";
import { startDashboard } from "./gateway.js";
import { dashboardOptions } from "./options.js";
const secret = "private_server_token_must_never_reach_browser_12345";
async function fixture(assets: false | string = false) {
  const streams = new Set<ServerResponse>();
  let sequence = 0;
  const instanceId = randomUUID();
  let calls = 0,
    release: (() => void) | undefined;
  const upstream = createServer((req, res) => {
    void (async () => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
      expect(req.headers.authorization).toBe(`Bearer ${secret}`);
      const send = (value: unknown) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (req.url === "/connection/identity") return send({ protocolVersion: 1, instanceId, role: "primary" });
      if (req.url === "/snapshot")
        return send({
          sequence,
          healthy: true,
          closing: false,
          engines: [],
          agents: [],
          conversations: [],
          executions: [],
          pending: [],
          steering: [],
        });
      if (req.url?.startsWith("/events/stream")) {
        streams.add(res);
        res.once("close", () => streams.delete(res));
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.flushHeaders();
        res.write(": fixture\n\n");
        return;
      }
      if (req.url?.startsWith("/remote-hosts/")) {
        calls++;
        return send({ method: req.method, url: req.url, body });
      }
      if (req.url === "/directories/select") return send({ instanceId, path: body.path });
      if (req.url === "/agents") {
        calls++;
        if (body.id === "held")
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        return send(body);
      }
      if (req.url === "/conversations") {
        calls++;
        return send(body);
      }
      res.writeHead(404);
      res.end();
    })();
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const address = upstream.address() as { port: number };
  const dashboard = await startDashboard({ origin: `http://127.0.0.1:${address.port}`, token: secret, assets });
  const post = (path: string, value?: unknown, headers: Record<string, string> = {}) =>
    fetch(dashboard.origin + path, {
      method: "POST",
      headers: {
        origin: dashboard.origin,
        ...(value === undefined ? {} : { "Content-Type": "application/json" }),
        ...headers,
      },
      ...(value === undefined ? {} : { body: JSON.stringify(value) }),
    });
  const login = async () => {
    const response = await post("/api/login", { password: dashboard.password });
    expect(response.status).toBe(200);
    const value = await response.json();
    return { cookie: response.headers.get("set-cookie")!.split(";")[0]!, "x-cwb-csrf": value.csrfToken };
  };
  return {
    dashboard,
    get streamCount() {
      return streams.size;
    },
    emit() {
      const event = {
        sequence: ++sequence,
        event: { type: "execution.output", conversationId: "c", executionId: "e", text: `event-${sequence}` },
      };
      for (const stream of streams) stream.write(`id: ${sequence}\ndata: ${JSON.stringify(event)}\n\n`);
    },
    post,
    login,
    get calls() {
      return calls;
    },
    get release() {
      return release;
    },
    upstream,
    async close() {
      release?.();
      await dashboard.close();
      await new Promise<void>((resolve) => {
        upstream.close(() => resolve());
        upstream.closeAllConnections();
      });
    },
  };
}
it("requires same-origin login, private per-session cookies and CSRF, with independent source grants", async () => {
  const f = await fixture();
  try {
    expect((await fetch(f.dashboard.origin + "/api/session")).status).toBe(401);
    expect(
      (await f.post("/api/login", { password: f.dashboard.password }, { origin: "http://127.0.0.1:1" })).status,
    ).toBe(403);
    expect((await f.post("/api/login", { password: "汉".repeat(f.dashboard.password.length) })).status).toBe(401);
    const response = await f.post("/api/login", { password: f.dashboard.password });
    const cookies = response.headers.get("set-cookie")!;
    expect(cookies).toContain("HttpOnly");
    expect(cookies).toContain("SameSite=Strict");
    const a = { cookie: cookies.split(";")[0]!, "x-cwb-csrf": (await response.json()).csrfToken },
      b = await f.login();
    const session = await fetch(f.dashboard.origin + "/api/session", { headers: a });
    expect(session.status).toBe(200);
    expect(await session.text()).not.toContain(secret);
    expect(
      (
        await f.post(
          "/api/rpc",
          { operation: "create-agent", input: { id: "a", engine: "codex" } },
          { cookie: a.cookie },
        )
      ).status,
    ).toBe(403);
    expect((await f.post("/api/rpc", { operation: "raw-http", input: { url: "http://evil" } }, a)).status).toBe(400);
    expect((await f.post("/api/rpc", { operation: "state", input: { unexpected: true } }, a)).status).toBe(400);
    expect(
      (await f.post("/api/rpc", { operation: "select-primary-source", input: { purpose: "cwd", path: "/server" } }, a))
        .status,
    ).toBe(200);
    const input = { id: "conversation", agentId: "agent", cwd: "/server" };
    expect((await (await f.post("/api/rpc", { operation: "create-conversation", input }, b)).json()).statusCode).toBe(
      400,
    );
    expect(f.calls).toBe(0);
    expect((await (await f.post("/api/rpc", { operation: "create-conversation", input }, a)).json()).ok).toBe(true);
    expect(f.calls).toBe(1);
    expect((await f.post("/api/logout", undefined, a)).status).toBe(200);
    expect((await fetch(f.dashboard.origin + "/api/session", { headers: a })).status).toBe(401);
    expect((await fetch(f.dashboard.origin + "/api/session", { headers: b })).status).toBe(200);
  } finally {
    await f.close();
  }
});
it("does not classify a dispatched write as rejected when logout wins its response", async () => {
  const f = await fixture();
  try {
    const a = await f.login(),
      b = await f.login();
    const pending = f.post("/api/rpc", { operation: "create-agent", input: { id: "held", engine: "codex" } }, a);
    await new Promise<void>((resolve, reject) => {
      let n = 0;
      const timer = setInterval(() => {
        if (f.release) {
          clearInterval(timer);
          resolve();
        } else if (++n > 100) {
          clearInterval(timer);
          reject(Error("no dispatch"));
        }
      }, 10);
    });
    await f.post("/api/logout", undefined, a);
    f.release!();
    const value = await (await pending).json();
    expect(value.ok).toBe(false);
    expect(value).not.toHaveProperty("statusCode");
    expect(f.calls).toBe(1);
    expect((await fetch(f.dashboard.origin + "/api/session", { headers: b })).status).toBe(200);
  } finally {
    await f.close();
  }
});
it("rejects unconfigured Host ports and raw GET bodies, and closes unfinished uploads", async () => {
  const f = await fixture();
  try {
    const forwarded = await new Promise<number>((resolve) => {
      const bytes = JSON.stringify({ password: f.dashboard.password });
      const req = request(
        f.dashboard.origin + "/api/login",
        {
          method: "POST",
          headers: {
            host: "127.0.0.1:43219",
            origin: "http://127.0.0.1:43219",
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(bytes),
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode!);
        },
      );
      req.end(bytes);
    });
    expect(forwarded).toBe(403);
    const a = await f.login();
    const status = await new Promise<number>((resolve) => {
      const req = request(
        f.dashboard.origin + "/api/session",
        { method: "GET", headers: { cookie: a.cookie, "Content-Type": "application/json", "Content-Length": 2 } },
        (res) => {
          res.resume();
          resolve(res.statusCode!);
        },
      );
      req.end("{}");
    });
    expect(status).toBe(400);
    const socket = connect(Number(new URL(f.dashboard.origin).port), "127.0.0.1");
    socket.on("error", (error) => expect((error as NodeJS.ErrnoException).code).toBe("ECONNRESET"));
    await new Promise<void>((resolve) => socket.once("connect", resolve));
    socket.write(
      `POST /api/login HTTP/1.1\r\nHost: ${new URL(f.dashboard.origin).host}\r\nOrigin: ${f.dashboard.origin}\r\nContent-Type: application/json\r\nContent-Length: 10000\r\n\r\n{`,
    );
    const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
    await f.dashboard.close();
    await closed;
  } finally {
    await f.close();
  }
});
it("strictly parses all CLI options before any credential read or listener", () => {
  expect(dashboardOptions(["--help"])).toBeUndefined();
  expect(dashboardOptions([])).toEqual({ descriptor: undefined, port: 0, bind: "127.0.0.1" });
  expect(dashboardOptions(["start", "--port", "12345"])).toMatchObject({ port: 12345, bind: "127.0.0.1" });
  expect(dashboardOptions(["start", "--server-connection", "/private.json", "--port", "0"])).toEqual({
    descriptor: "/private.json",
    port: 0,
    bind: "0.0.0.0",
  });
  expect(
    dashboardOptions([
      "start",
      "--server-connection",
      "/private.json",
      "--public-origin",
      "https://example.test:443",
      "--bind",
      "127.0.0.1",
    ]),
  ).toMatchObject({ bind: "127.0.0.1", publicOrigin: "https://example.test" });
  for (const args of [
    ["start", "--server-connection", "relative"],
    ["start", "--server-connection", "/a", "--port", "-1"],
    ["start", "--server-connection", "/a", "--port", "70000"],
    ["start", "--server-connection", "/a", "--server-connection", "/b"],
    ["start", "--server-connection", "/a", "--host", "0.0.0.0"],
    ["start", "--server-connection", "/a", "--bind", "192.168.1.2"],
    ["start", "--server-connection", "/a", "--public-origin", "http://0.0.0.0:42"],
    ["start", "--server-connection", "/a", "--public-origin", "https://example.test/path"],
  ])
    expect(() => dashboardOptions(args)).toThrow();
});

it("uses a distinct cookie name for each gateway on the same host", async () => {
  const f = await fixture();
  let other: Awaited<ReturnType<typeof startDashboard>> | undefined;
  try {
    const address = f.upstream.address() as { port: number };
    other = await startDashboard({ origin: `http://127.0.0.1:${address.port}`, token: secret, assets: false });
    const a = await f.login(),
      response = await fetch(other.origin + "/api/login", {
        method: "POST",
        headers: { origin: other.origin, "Content-Type": "application/json" },
        body: JSON.stringify({ password: other.password }),
      });
    const b = response.headers.get("set-cookie")!.split(";")[0]!;
    expect(a.cookie.split("=")[0]).not.toBe(b.split("=")[0]);
    const both = a.cookie + "; " + b;
    expect((await fetch(other.origin + "/api/session", { headers: { cookie: both } })).status).toBe(200);
    const logout = await f.post("/api/logout", undefined, { ...a, cookie: both });
    expect(logout.headers.get("set-cookie")).not.toContain(b.split("=")[0]);
    expect(logout.headers.get("clear-site-data")).toBeNull();
    expect((await fetch(other.origin + "/api/session", { headers: { cookie: both } })).status).toBe(200);
  } finally {
    await other?.close();
    await f.close();
  }
});

it("fans out one real upstream SSE to independent authenticated browser streams and replays only newer events", async () => {
  const f = await fixture(),
    aborts: AbortController[] = [],
    readers: ReadableStreamDefaultReader<Uint8Array>[] = [];
  const readUntil = async (reader: ReadableStreamDefaultReader<Uint8Array>, needle: string) => {
    let text = "";
    while (!text.includes(needle)) {
      const part = await reader.read();
      if (part.done) throw Error("stream ended before " + needle);
      text += new TextDecoder().decode(part.value);
    }
    return text;
  };
  const open = async (cookie: string, after: number) => {
    const abort = new AbortController();
    aborts.push(abort);
    const response = await fetch(`${f.dashboard.origin}/api/events?after=${after}`, {
      headers: { cookie },
      signal: abort.signal,
    });
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    readers.push(reader);
    return { reader, abort };
  };
  try {
    const a = await f.login(),
      b = await f.login();
    await vi.waitFor(() => expect(f.streamCount).toBe(1));
    const x = await open(a.cookie, 0),
      y = await open(b.cookie, 0);
    await Promise.all([readUntil(x.reader, "event: state"), readUntil(y.reader, "event: state")]);
    f.emit();
    await Promise.all([readUntil(x.reader, "id: 1"), readUntil(y.reader, "id: 1")]);
    x.abort.abort();
    await x.reader.cancel().catch(() => {});
    f.emit();
    await readUntil(y.reader, "id: 2");
    const resumed = await open(a.cookie, 1),
      replay = await readUntil(resumed.reader, "id: 2");
    expect(replay).not.toContain("id: 1");
    expect(f.streamCount).toBe(1);
    await f.post("/api/logout", undefined, b);
    expect((await y.reader.read()).done).toBe(true);
    f.emit();
    expect(await readUntil(resumed.reader, "id: 3")).toContain("event-3");
  } finally {
    for (const abort of aborts) abort.abort();
    for (const reader of readers) await reader.cancel().catch(() => {});
    await f.close();
  }
});
it("serves only the closed Dashboard manifest graph with a response-specific CSP nonce", async () => {
  const { mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises"),
    { join } = await import("node:path"),
    { tmpdir } = await import("node:os");
  const directory = await mkdtemp(join(tmpdir(), "cwb-dashboard-assets-"));
  let f: Awaited<ReturnType<typeof fixture>> | undefined;
  try {
    await mkdir(join(directory, ".vite"));
    await mkdir(join(directory, "assets"));
    await writeFile(
      join(directory, ".vite/manifest.json"),
      JSON.stringify({ "dashboard.html": { file: "assets/dashboard-abcdefgh.js", isEntry: true } }),
    );
    await writeFile(join(directory, "assets/dashboard-abcdefgh.js"), "console.log('build asset')");
    await writeFile(
      join(directory, "dashboard.html"),
      '<html><head><script type="module" src="/assets/dashboard-abcdefgh.js"></script></head><body><div id="root"></div></body></html>',
    );
    f = await fixture(directory);
    const first = await fetch(f.dashboard.origin),
      policy = first.headers.get("content-security-policy")!,
      html = await first.text();
    const nonce = html.match(/nonce="([^"]+)"/)![1]!;
    expect(policy).toContain(`'nonce-${nonce}'`);
    expect(policy).toContain("frame-ancestors 'none'");
    expect(html).not.toContain(secret);
    expect(await (await fetch(f.dashboard.origin)).text()).not.toContain(`nonce="${nonce}"`);
    expect((await fetch(f.dashboard.origin + "/assets/dashboard-abcdefgh.js")).status).toBe(200);
    for (const path of [
      "/desktop.html",
      "/.vite/manifest.json",
      "/src/dashboard/main.tsx",
      "/assets/dashboard-abcdefgh.js.map",
    ])
      expect((await fetch(f.dashboard.origin + path)).status).toBe(404);
  } finally {
    await f?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it("binds one canonical public browser origin and HTTPS cookies without trusting proxy headers", async () => {
  const f = await fixture();
  const reservation = createServer();
  await new Promise<void>((resolve) => reservation.listen(0, "127.0.0.1", resolve));
  const port = (reservation.address() as { port: number }).port;
  await new Promise<void>((resolve) => reservation.close(() => resolve()));
  let dashboard: Awaited<ReturnType<typeof startDashboard>> | undefined;
  try {
    const address = f.upstream.address() as { port: number };
    dashboard = await startDashboard({
      origin: `http://127.0.0.1:${address.port}`,
      token: secret,
      assets: false,
      port,
      publicOrigin: "https://dashboard.example.test:443",
    });
    expect(dashboard.origin).toBe("https://dashboard.example.test");
    const raw = (path: string, headers: Record<string, string>, value?: unknown) =>
      new Promise<{ status: number; cookie?: string }>((resolve, reject) => {
        const bytes = value === undefined ? undefined : JSON.stringify(value);
        const req = request(
          `http://127.0.0.1:${port}${path}`,
          {
            method: "POST",
            headers: {
              ...(bytes === undefined
                ? {}
                : { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(bytes) }),
              ...headers,
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.once("end", () => {
              const dto = JSON.parse(Buffer.concat(chunks).toString());
              resolve({ status: res.statusCode!, cookie: res.headers["set-cookie"]?.[0], ...dto });
            });
          },
        );
        req.once("error", reject);
        req.end(bytes);
      });
    const login = (await raw(
      "/api/login",
      { host: "DASHBOARD.example.test:443", origin: "https://dashboard.example.test:443" },
      { password: dashboard.password },
    )) as { status: number; cookie: string; csrfToken: string };
    expect(login.status).toBe(200);
    expect(login.cookie).toContain("; Secure");
    expect(login.cookie).toContain("HttpOnly; SameSite=Strict");
    expect(
      (
        await raw(
          "/api/login",
          {
            host: `127.0.0.1:${port}`,
            origin: "https://dashboard.example.test",
            "X-Forwarded-Host": "dashboard.example.test",
            "X-Forwarded-Proto": "https",
          },
          { password: dashboard.password },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await raw(
          "/api/login",
          { host: "dashboard.example.test", origin: "http://dashboard.example.test" },
          { password: dashboard.password },
        )
      ).status,
    ).toBe(403);
    const logout = await raw("/api/logout", {
      host: "dashboard.example.test",
      origin: "https://dashboard.example.test",
      cookie: login.cookie.split(";")[0]!,
      "x-cwb-csrf": login.csrfToken,
    });
    expect(logout.status).toBe(200);
    expect(logout.cookie).toContain("Max-Age=0; Secure");
    expect(logout.cookie).not.toContain(secret);
  } finally {
    await dashboard?.close();
    await f.close();
  }
});

it("never exposes Electron local-management capabilities through authenticated Dashboard RPC", async () => {
  const f = await fixture();
  try {
    const session = await f.login();
    for (const operation of [
      "local-server-detect",
      "local-server-choose-package",
      "local-server-install-preview",
      "local-server-install",
      "local-server-status",
      "local-server-command",
      "local-server-receipt",
      "local-server-operations",
      "local-server-inspect",
    ]) {
      const response = await f.post("/api/rpc", { operation }, session);
      expect(response.status).toBe(409);
      expect(await response.text()).not.toContain(secret);
    }
    expect(f.calls).toBe(0);
  } finally {
    await f.close();
  }
});

it("routes authenticated worker conversation capabilities through the fixed broker and rejects raw cwd", async () => {
  const f = await fixture();
  try {
    const session = await f.login();
    const target = { hostId: randomUUID(), instanceId: randomUUID() },
      requestId = randomUUID(),
      selectionId = randomUUID();
    const rpc = async (operation: string, value: unknown) => {
      const response = await f.post("/api/rpc", { operation, input: value }, session);
      return { response, result: await response.json() };
    };
    for (const [operation, value, path] of [
      ["remote-workbench-preferences", target, `workbench-preferences?instanceId=${target.instanceId}`],
      [
        "remote-conversation-start-receipt",
        { ...target, requestId },
        `conversation-starts/${requestId}?instanceId=${target.instanceId}`,
      ],
      [
        "start-remote-conversation",
        { ...target, requestId, id: requestId, conversationId: "c", executionId: "e", input: "first", selectionId },
        "conversation-starts",
      ],
      [
        "save-remote-workbench-preferences",
        { ...target, requestId, expectedRevision: 0, defaultAgentId: null, selectionId, onboardingHandled: true },
        "workbench-preferences",
      ],
      [
        "rename-remote-conversation",
        { ...target, requestId, conversationId: "c", expectedRevision: 0, title: "manual" },
        "conversations/c/title",
      ],
    ] as const) {
      const { response, result } = await rpc(operation, value);
      expect(response.status).toBe(200);
      expect(result).toMatchObject({ ok: true, value: { url: `/remote-hosts/${target.hostId}/runtime/${path}` } });
      expect(JSON.stringify(result)).not.toContain(secret);
    }
    expect(f.calls).toBe(5);
    const rejected = await rpc("start-remote-conversation", {
      ...target,
      requestId,
      id: requestId,
      conversationId: "c",
      executionId: "e",
      input: "first",
      cwd: "/arbitrary",
    });
    expect(rejected.result).toMatchObject({ ok: false, statusCode: 400 });
    const unsupported = await rpc("remote-workbench-preferences", { ...target, url: "/arbitrary" });
    expect(unsupported.result).toMatchObject({ ok: false, statusCode: 400 });
    expect(f.calls).toBe(5);
  } finally {
    await f.close();
  }
});

it("accepts both initial Agent documents over the scoped RPC without enlarging other operation limits", async () => {
  const f = await fixture();
  try {
    const session = await f.login();
    const target = { hostId: randomUUID(), instanceId: randomUUID() };
    const input = {
      target,
      id: "request",
      agentId: "agent",
      engine: "codex",
      name: "Fixture",
      configurationId: null,
      setDefault: false,
      initialPrompt: "p".repeat(600_000),
      initialMemory: "m".repeat(600_000),
    };
    const operation = "setup-agent";
    const payload = { operation, input };
    expect((await f.post("/api/rpc/setup-agent", { operation })).status).toBe(401);
    expect((await f.post("/api/rpc", payload, session)).status).toBe(413);
    expect((await f.post("/api/rpc/setup-agent", { operation: "state" }, session)).status).toBe(400);
    const response = await f.post("/api/rpc/setup-agent", payload, session);
    expect(response.status).toBe(200);
    const value = await response.json();
    expect(value).toMatchObject({
      ok: true,
      value: {
        url: `/remote-hosts/${target.hostId}/runtime/agent-setups`,
        body: { instanceId: target.instanceId },
      },
    });
    expect(value.value.body.intent.initialPrompt).toHaveLength(600_000);
    expect(value.value.body.intent.initialMemory).toHaveLength(600_000);
    expect(f.calls).toBe(1);
  } finally {
    await f.close();
  }
});
