import { chmod, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it } from "vitest";
import { McpResourceStore } from "./mcp-store.js";
import { resolveMcpCommand, validMcpDefinition, type McpDefinition } from "./mcp-definition.js";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "cwb-mcp-store-"));
  roots.push(root);
  return { root, store: new McpResourceStore(join(root, "private")) };
}
const definition = (): Extract<McpDefinition, { transport: "stdio" }> => ({
  id: randomUUID(),
  revision: 1,
  name: "私有 MCP",
  kind: "mcp",
  transport: "stdio",
  command: "nonexistent-fixture-command",
  args: ["--fixture"],
  env: { FIXTURE_SECRET: "private-fixture-credential" },
});

it("registers without launching, keeps immutable revisions privately and returns only public metadata", async () => {
  const { store } = await setup(),
    first = definition();
  const publicValue = store.save(first);
  expect(store.save(first)).toEqual(publicValue);
  expect(JSON.stringify(publicValue)).not.toContain("private-fixture-credential");
  expect(JSON.stringify(publicValue)).not.toContain("--fixture");
  expect(() => store.save({ ...first, name: "Different" })).toThrow("内容不同");
  store.save({ ...first, revision: 2, name: "已修改", env: { FIXTURE_SECRET: "replacement-fixture-credential" } }, 1);
  expect(() => store.save({ ...first, revision: 2 }, 1)).toThrow("版本已变化");
  expect(store.resolve(first.id, 1)).toEqual(first);
  const restored = new McpResourceStore(store.directory);
  expect(restored.list()).toMatchObject([{ id: first.id, revision: 2 }]);
  expect(restored.secretValues()).toEqual(["private-fixture-credential", "replacement-fixture-credential"]);
  if (process.platform !== "win32") {
    expect((await stat(store.directory)).mode & 0o777).toBe(0o700);
    expect((await stat(store.path)).mode & 0o777).toBe(0o600);
  }
});

it("guards references before deletion, erases all secret revisions, and never revives a deleted ID", async () => {
  const { store } = await setup(),
    first = definition();
  store.save(first);
  expect(() =>
    store.remove(first.id, () => {
      throw new Error("Bound Agent");
    }),
  ).toThrow("Bound Agent");
  expect(store.list()).toHaveLength(1);
  store.remove(first.id, () => {});
  store.remove(first.id, () => {
    throw new Error("Should not be called for tombstone");
  });
  expect(new McpResourceStore(store.directory).list()).toEqual([]);
  expect(await readFile(store.path, "utf8")).not.toContain("private-fixture-credential");
  expect(() => store.save(first)).toThrow("不能复用");
});

it("rejects unsupported native fields or unsafe routes instead of silently dropping them", async () => {
  const { store } = await setup(),
    first = definition();
  const http = {
    id: first.id,
    revision: 1,
    name: "HTTP fixture",
    kind: "mcp",
    transport: "http",
    url: "http://127.0.0.1:4567/private/mcp",
    headers: { Authorization: "Bearer fixture-header-secret" },
  };
  for (const bad of [
    { ...first, cwd: "/tmp" },
    { ...first, command: "./node" },
    { ...first, command: "node --inspect" },
    { ...http, transport: "sse" },
    { ...http, oauth: {} },
    { ...http, url: "https://example.test/mcp?key=fixture-sensitive" },
    { ...http, url: "https://user:password@example.test/mcp" },
    { ...http, headers: { Authorization: "one", authorization: "two" } },
  ]) {
    expect(validMcpDefinition(bad)).toBe(false);
    expect(() => store.save(bad as McpDefinition)).toThrow("格式无效");
  }
  expect(store.list()).toEqual([]);
  expect(store.save(http as McpDefinition)).toMatchObject({
    endpointOrigin: "http://127.0.0.1:4567",
    headerNames: ["Authorization"],
  });
  expect(JSON.stringify(store.list())).not.toContain("/private/mcp");
  expect(JSON.stringify(store.list())).not.toContain("fixture-header-secret");
  expect(
    validMcpDefinition({ ...first, args: ["console.log(\n'fixture'\n)"], env: { MULTILINE: "line1\nline2" } }),
  ).toBe(true);
  expect(validMcpDefinition({ ...first, args: ["invalid\0argument"] })).toBe(false);
  expect(validMcpDefinition({ ...http, headers: { Authorization: "invalid\r\nheader" } })).toBe(false);
});

it("isolates malformed or symlinked private files with sanitized errors", async () => {
  const { store, root } = await setup();
  store.save(definition());
  await writeFile(store.path, '{"secret":"private-invalid-fixture"}');
  expect(() => store.list()).toThrow("无法安全读取");
  try {
    store.list();
  } catch (error) {
    expect(String(error)).not.toContain("private-invalid-fixture");
  }
  const marker = join(root, "outside");
  await writeFile(marker, "outside-marker");
  await rm(store.path);
  await symlink(marker, store.path);
  expect(() => store.list()).toThrow("无法安全读取");
  expect(await readFile(marker, "utf8")).toBe("outside-marker");
});

it("validates every saved private revision rather than trusting the JSON shell", async () => {
  const { store } = await setup(),
    first = definition();
  store.save(first);
  const value = JSON.parse(await readFile(store.path, "utf8"));
  value.resources[0].env.FIXTURE_SECRET = { unsafe: "not a string" };
  await writeFile(store.path, JSON.stringify(value));
  expect(() => store.resolve(first.id, 1)).toThrow("无法安全读取");
});
it("reports deterministic total-vault capacity before writing and preserves existing revisions", async () => {
  const { store } = await setup(),
    first = {
      ...definition(),
      env: Object.fromEntries(Array.from({ length: 40 }, (_, n) => ["VALUE_" + n, "opaque-" + "x".repeat(15000)])),
    };
  store.save(first);
  const before = await readFile(store.path, "utf8");
  try {
    store.save({ ...first, revision: 2 }, 1);
    throw new Error("Expected capacity rejection");
  } catch (error) {
    expect(error).toMatchObject({ statusCode: 413 });
  }
  expect(await readFile(store.path, "utf8")).toBe(before);
  expect(store.list()).toMatchObject([{ revision: 1 }]);
});

it("resolves only a simple executable name in literal absolute PATH directories at execution time", async () => {
  const { root } = await setup(),
    command = join(root, "fixture-command");
  await writeFile(command, "#!/bin/sh\nexit 0\n");
  await chmod(command, 0o700);
  expect(await resolveMcpCommand("fixture-command", `relative:${root}`)).toBe(command);
  expect(await resolveMcpCommand(command, "")).toBe(command);
  await expect(resolveMcpCommand("./fixture-command", root)).rejects.toThrow("简单命令");
  await expect(resolveMcpCommand("fixture-command; true", root)).rejects.toThrow("简单命令");
  await expect(resolveMcpCommand("missing", root)).rejects.toThrow("不存在");
  await expect(resolveMcpCommand(root, "")).rejects.toThrow("不存在");
});

it("preserves case-sensitive environment names while rejecting case-insensitive duplicate HTTP headers", () => {
  const value = { ...definition(), env: { FOO: "upper", foo: "lower" } };
  expect(validMcpDefinition(value)).toBe(true);
  expect(
    validMcpDefinition({
      id: value.id,
      revision: 1,
      kind: "mcp",
      name: "H",
      transport: "http",
      url: "http://localhost:3000/mcp",
      headers: { Token: "a", token: "b" },
    }),
  ).toBe(false);
});
