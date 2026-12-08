import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { McpTests } from "./mcp-test.js";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const operation of cleanup.splice(0).reverse()) await operation();
});

async function setup() {
  const root = await mkdtemp(join(tmpdir(), "cwb-mcp-probe-"));
  cleanup.push(() => rm(root, { force: true, recursive: true }));
  const tests = new McpTests(root);
  const definition = { id: randomUUID(), kind: "mcp", name: "Probe", revision: 1 } as const;
  return { root, tests, definition };
}

it("lists bounded tools from a real stdio process, never calls a tool and closes stdin before returning", async () => {
  const { root, tests, definition } = await setup(),
    entry = join(root, "fixture.cjs"),
    log = join(root, "methods.log");
  await writeFile(
    entry,
    `
const readline = require("node:readline");
const fs = require("node:fs");
const log = process.argv[2];
const input = readline.createInterface({ input: process.stdin });
input.on("line", line => {
  const request = JSON.parse(line);
  fs.appendFileSync(log, request.method + "\\n");
  if (request.id === undefined) return;
  const result = request.method === "initialize"
    ? { protocolVersion: request.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } }
    : { tools: Array.from({ length: 101 }, (_, index) => ({ name: "tool_" + index, inputSchema: { type: "object" } })) };
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }) + "\\n");
});
input.on("close", () => fs.appendFileSync(log, "closed\\n"));
`,
  );
  const result = await tests.run({
    ...definition,
    transport: "stdio",
    command: process.execPath,
    args: [entry, log],
    env: {},
  });
  expect(result).toMatchObject({ state: "passed", incomplete: true });
  if (result.state !== "passed") throw Error("Expected tool list");
  expect(result.tools).toHaveLength(100);
  expect(result.tools[0]).toBe("tool_0");
  expect((await readFile(log, "utf8")).trim().split("\n")).toEqual([
    "initialize",
    "notifications/initialized",
    "tools/list",
    "closed",
  ]);
  expect(new McpTests(root).read(definition.id)).toEqual(result);
});

it.each(["success", "failure", "pages"] as const)(
  "tests a real HTTP MCP session and terminates it after %s",
  async (mode) => {
    const { tests, definition } = await setup();
    const methods: string[] = [];
    let pages = 0;
    const seenHeaders: (string | undefined)[] = [];
    const server = createServer(async (req, res) => {
      seenHeaders.push(req.headers.authorization);
      if (req.method === "GET") return res.writeHead(405).end();
      if (req.method === "DELETE") {
        methods.push("DELETE:" + req.headers["mcp-session-id"]);
        return res.writeHead(204).end();
      }
      let body = "";
      for await (const chunk of req) body += chunk;
      const request = JSON.parse(body);
      methods.push(request.method);
      if (request.id === undefined) return res.writeHead(202).end();
      const headers = { "content-type": "application/json", "mcp-session-id": "fixture-session" };
      const envelope = { jsonrpc: "2.0", id: request.id };
      if (request.method === "initialize")
        return res.writeHead(200, headers).end(
          JSON.stringify({
            ...envelope,
            result: {
              protocolVersion: request.params.protocolVersion,
              capabilities: { tools: {} },
              serverInfo: { name: "fixture", version: "1" },
            },
          }),
        );
      return res.writeHead(200, headers).end(
        JSON.stringify(
          mode === "failure"
            ? { ...envelope, error: { code: -32000, message: "secret-private-failure" } }
            : mode === "pages"
              ? {
                  ...envelope,
                  result: {
                    tools: [{ name: "tool_" + ++pages, inputSchema: { type: "object" } }],
                    nextCursor: String(pages),
                  },
                }
              : { ...envelope, result: { tools: [] } },
        ),
      );
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    cleanup.push(
      () =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        }),
    );
    const address = server.address();
    if (!address || typeof address === "string") throw Error("Expected local fixture");
    const result = await tests.run({
      ...definition,
      transport: "http",
      url: `http://127.0.0.1:${address.port}/mcp`,
      headers: { Authorization: "Bearer fixture-only-secret" },
    });
    expect(result).toMatchObject(
      mode === "success"
        ? { state: "passed", tools: [], incomplete: false }
        : mode === "pages"
          ? { state: "passed", incomplete: true }
          : { state: "failed", reason: "connection" },
    );
    expect(JSON.stringify(result)).not.toMatch(/secret|failure/);
    expect(methods).toEqual([
      "initialize",
      "notifications/initialized",
      ...Array.from({ length: mode === "pages" ? 10 : 1 }, () => "tools/list"),
      "DELETE:fixture-session",
    ]);
    expect(seenHeaders.every((value) => value === "Bearer fixture-only-secret")).toBe(true);
  },
);
