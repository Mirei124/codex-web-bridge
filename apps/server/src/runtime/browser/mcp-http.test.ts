import { afterEach, expect, it, vi } from "vitest";
import { LocalMcpHttp } from "../local-mcp-http.js";
const cleanup: LocalMcpHttp<{ version?: string }>[] = [];
afterEach(async () => {
  for (const server of cleanup.splice(0)) await server.close();
});
async function fixture() {
  const scope: { version?: string } = {};
  let active = true;
  const call = vi.fn(async () => ({ content: [{ type: "text" as const, text: "ok" }] }));
  const server = new LocalMcpHttp({
    name: "cwb_internal_browser",
    authorize(token) {
      if (token !== "a".repeat(43) || !active) throw Error("private-auth-secret");
      return scope;
    },
    check() {
      if (!active) throw Error("private-state-secret");
    },
    tools: () => [],
    call,
  });
  cleanup.push(server);
  await server.start();
  const post = (body: unknown, extra: Record<string, string> = {}) =>
    fetch(server.url, {
      method: "POST",
      headers: { authorization: `Bearer ${"a".repeat(43)}`, "content-type": "application/json", ...extra },
      body: JSON.stringify(body),
    });
  const init = await post({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fixture", version: "1" } },
  });
  expect(init.status).toBe(200);
  return {
    server,
    post,
    call,
    revoke: () => {
      active = false;
    },
  };
}
it("rejects hostile origins and expired attempt authority before tools dispatch", async () => {
  const f = await fixture();
  const rpc = {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "snapshot", arguments: { requestId: "x" } },
  };
  expect((await f.post(rpc, { Origin: "https://hostile.invalid" })).status).toBe(403);
  f.revoke();
  const response = await f.post(rpc);
  expect(response.status).toBe(401);
  expect(await response.text()).not.toContain("private-");
  expect(f.call).not.toHaveBeenCalled();
});
it("does not classify a post-dispatch exception as not-sent or expose its private message", async () => {
  const f = await fixture();
  f.call.mockRejectedValue(Error("private-fill-body-secret"));
  const response = await f.post({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "fill", arguments: { requestId: "x" } },
  });
  const body = JSON.stringify(await response.json());
  expect(body).toContain("unknown");
  expect(body).not.toContain("not-sent");
  expect(body).not.toContain("private-fill-body-secret");
});
it("rejects extra protocol fields before dispatch", async () => {
  const f = await fixture();
  await f.post({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "snapshot", arguments: { requestId: "x" }, owner: "forged" },
  });
  expect(f.call).not.toHaveBeenCalled();
});
