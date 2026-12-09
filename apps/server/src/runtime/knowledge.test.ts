import { mkdir, mkdtemp, readdir, readFile, writeFile, rm, symlink, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EngineStartRequest } from "@cwb/runtime-core";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { configureFixtureAgent } from "./engine-configuration/test-fixture.js";
import { RuntimeService } from "./service.js";
import { buildRuntimeApi } from "./api.js";
import { withKnowledgeReferences } from "./knowledge-execution.js";
import { KnowledgeFiles } from "./knowledge-files.js";
import { contentHash } from "./markdown-files.js";
const closes: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close();
});
async function setup() {
  const directory = await mkdtemp(join(tmpdir(), "cwb-knowledge-")),
    path = join(directory, "runtime.sqlite"),
    root = join(directory, "knowledge");
  const store = new RuntimeStorage(path),
    starts = vi.fn((_request: EngineStartRequest) => ({
      completion: Promise.resolve({ output: "ok" }),
      cancel: async () => {},
    }));
  const service = new RuntimeService({
    store,
    executable: process.execPath,
    agentDataDirectory: join(directory, "agents"),
    knowledgeDirectory: root,
    adapterFactory: () => ({
      id: "codex",
      capabilities: {
        changeDirectoryInSession: true,
        insertAtToolBoundary: false,
        releaseExecutionWhileWaiting: false,
      },
      start: starts,
      respondApproval: async () => {},
      respondUserInput: async () => {},
    }),
  });
  const token = "local-knowledge-test-token-at-least-thirty-two-chars",
    headers = { authorization: `Bearer ${token}` },
    app = buildRuntimeApi({ service, token });
  closes.push(async () => {
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers });
  const get = (url: string) => app.inject({ method: "GET", url, headers });
  return { service, store, starts, app, post, get, root, path, directory };
}
it("bounds referenced content without splitting a character and describes the omitted portions", () => {
  const path = "说明.md";
  const document = "x".repeat(127_999) + "😀末";
  const request = {
    id: "e",
    agentId: "a",
    conversationId: "c",
    attempts: 1,
    status: "running" as const,
    input: "用户任务",
    knowledgeReferences: [path, "其余.md"],
  };
  const rendered = withKnowledgeReferences(request, {
    readSavedText: (id) => (id === "说明" ? document : "后续"),
  });
  const rows = JSON.parse(rendered.input.split("\n\n").at(-1)!);
  expect(rows).toEqual([
    { path, text: "x".repeat(127_999), omitted: 3, total: 128_002 },
    { path: "其余.md", text: "后", omitted: 1, total: 2 },
  ]);
  expect(request.input).toBe("用户任务");
  expect(
    withKnowledgeReferences({ ...request, knowledgeReferences: undefined }, { readSavedText: vi.fn() }).input,
  ).toBe("用户任务");
});
describe("device-global knowledge", () => {
  it("creates idempotently, searches literal body/title case-insensitively and paginates", async () => {
    const { post, get } = await setup();
    const first = randomUUID(),
      second = randomUUID();
    expect((await post("/knowledge/documents", { id: first, text: "# Alpha\nHello 中文说明 .*" })).statusCode).toBe(
      201,
    );
    expect((await post("/knowledge/documents", { id: first, text: "# Alpha\nHello 中文说明 .*" })).statusCode).toBe(
      201,
    );
    expect((await post("/knowledge/documents", { id: first, text: "different" })).statusCode).toBe(409);
    await post("/knowledge/documents", { id: second, text: "# Beta\nother" });
    const all = (await get("/knowledge/documents?limit=1")).json();
    expect(all).toMatchObject({ total: 2, matched: 2, hasMore: true });
    expect(all.documents).toHaveLength(1);
    const next = (await get("/knowledge/documents?offset=1&limit=1")).json();
    expect(next.documents[0].id).not.toBe(all.documents[0].id);
    for (const query of ["HELLO", "中文说明", ".*"]) {
      const result = (await get(`/knowledge/documents?query=${encodeURIComponent(query)}`)).json();
      expect(result.matched).toBe(1);
      expect(result.documents[0].id).toBe(first);
    }
    expect((await get("/knowledge/documents?query=beta")).json().documents[0].id).toBe(second);
    expect((await get("/knowledge/documents?query=absent")).json().matched).toBe(0);
    expect((await post("/knowledge/documents", { id: first.toUpperCase(), text: "bad case" })).statusCode).toBe(400);
    expect((await get("/knowledge/documents?limit=101")).statusCode).toBe(400);
  });
  it("lists every real folder independently of pagination and opens Unicode paths without following links", async () => {
    const { post, get, root, directory } = await setup();
    const folder = "运行 手册/版本.二";
    const empty = "空目录";
    await mkdir(join(root, folder), { recursive: true });
    await mkdir(join(root, empty));
    await writeFile(join(directory, "secret.md"), "# outside the library");
    await symlink(directory, join(root, "不可信目录"));
    const id = `${folder}/有 空格.和点.${"长".repeat(24)}`;
    const filename = join(root, `${id}.md`);
    await writeFile(filename, `# 主文档\n${"前文".repeat(150)} 命中 .* first and 命中 .* later`);
    const list = (await get("/knowledge/documents?limit=1&folder=")).json();
    expect(list.folders).toEqual(expect.arrayContaining([folder, "运行 手册", empty]));
    expect(list.documents).toEqual([]);
    expect(list.folders).not.toContain("不可信目录");
    const matches = (await get(`/knowledge/documents?limit=1&query=${encodeURIComponent("命中 .*")}`)).json();
    expect(matches.documents).toHaveLength(1);
    expect(matches.documents[0]).toMatchObject({
      id,
      path: filename,
      excerpt: expect.stringContaining("命中 .* first"),
    });
    const url = `/knowledge/document?documentId=${encodeURIComponent(id)}`;
    const read = await get(url);
    expect(read.statusCode).toBe(200);
    await writeFile(filename, "# 磁盘改动");
    expect((await post(url, { expectedHash: read.json().hash, text: "# 过期" })).statusCode).toBe(409);
    const external = await get(url);
    expect((await post(url, { expectedHash: external.json().hash, text: "# 手动合并" })).statusCode).toBe(200);
    expect(await readFile(filename, "utf8")).toBe("# 手动合并");
    for (const prohibited of ["../secret", "不可信目录/secret", "运行 手册/../secret"]) {
      const response = await get(`/knowledge/document?documentId=${encodeURIComponent(prohibited)}`);
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(response.body).not.toContain("outside the library");
    }
    const created = await post("/knowledge/documents", { id: `${empty}/${randomUUID()}`, text: "# Nested" });
    expect(created.statusCode).toBe(201);
    expect((await get(`/knowledge/documents?folder=${encodeURIComponent(empty)}`)).json().documents).toHaveLength(1);
  });
  it("reads external changes and rejects stale saves without overwriting, while retaining only hash metadata", async () => {
    const { post, get, store } = await setup(),
      id = randomUUID();
    const created = (await post("/knowledge/documents", { id, text: "# original" })).json();
    await writeFile(created.path, "# external\ncurrent");
    expect((await get(`/knowledge/documents/${id}`)).json().text).toBe("# external\ncurrent");
    expect(
      (await post(`/knowledge/documents/${id}`, { expectedHash: created.hash, text: "overwrite" })).statusCode,
    ).toBe(409);
    const current = (await get(`/knowledge/documents/${id}`)).json();
    expect((await post(`/knowledge/documents/${id}`, { expectedHash: current.hash, text: "# saved" })).statusCode).toBe(
      200,
    );
    expect(await readFile(created.path, "utf8")).toBe("# saved");
    expect(store.knowledgeWrites().every((item) => !("text" in item))).toBe(true);
  });
  it("queues device paths only and resolves the latest readable content at execution start", async () => {
    const { service, store, post, get, starts, root, directory } = await setup();
    const id = "运行 手册/配置.说明";
    const missing = "运行 手册/已移动.md";
    const path = join(root, `${id}.md`);
    const other = join(root, missing);
    await mkdir(join(root, "运行 手册"), { recursive: true });
    await writeFile(path, "# draft-start-version");
    await writeFile(other, "# move-should-not-follow");
    service.createAgent({ id: "a", engine: "codex" });
    configureFixtureAgent(service, "a");
    service.createConversation({ id: "c", agentId: "a", cwd: directory });
    service.setAgentPaused("a", true);
    const references = [`${id}.md`, missing];
    expect(
      (await post("/executions", { id: "bad", conversationId: "c", input: "", knowledgeReferences: ["../outside.md"] }))
        .statusCode,
    ).toBe(400);
    const submitted = await post("/executions", {
      id: "e",
      conversationId: "c",
      input: "",
      knowledgeReferences: references,
    });
    expect(submitted.statusCode).toBe(202);
    expect(submitted.json()).toMatchObject({ input: "", knowledgeReferences: references, status: "queued" });
    await rename(path, path + ".moved");
    await writeFile(path, "# replacement-at-original-path");
    await rename(other, other + ".moved");
    expect(starts).not.toHaveBeenCalled();
    service.setAgentPaused("a", false);
    await vi.waitFor(() => expect(starts).toHaveBeenCalledOnce());
    const native = starts.mock.calls[0]![0].execution.input;
    expect(native).toContain("# replacement-at-original-path");
    expect(native).toContain(missing);
    expect(native).toContain("继续处理其余任务");
    expect(native).not.toContain("draft-start-version");
    expect(native).not.toContain("move-should-not-follow");
    await vi.waitFor(() => expect(store.execution("e")?.status).toBe("completed"));
    expect(store.execution("e")).toMatchObject({ input: "", knowledgeReferences: references });
    const latest = await get(`/knowledge/document?documentId=${encodeURIComponent(id)}`);
    expect(latest.json().text).toBe("# replacement-at-original-path");
  });
  it("stores multi-scope pins once and orders the current conversation without injecting documents", async () => {
    const { post, get, service, store, starts, root, directory } = await setup();
    for (const id of ["p1", "p2", "p3"]) {
      await service.projects.create({ id, requestId: `new-${id}`, name: id, cwd: directory });
    }
    service.createAgent({ id: "a", engine: "codex" });
    service.createAgent({ id: "b", engine: "codex" });
    configureFixtureAgent(service, "a");
    service.createConversation({ id: "c", agentId: "a", cwd: directory, projectId: "p1" });
    await mkdir(root, { recursive: true });
    const names = {
      shared: "B Shared",
      project: "C Project",
      agent: "D Agent",
      global: "A Global",
      loose: "E Unpinned",
    };
    for (const [id, name] of Object.entries(names))
      await writeFile(join(root, `${id}.md`), `# ${name}\nPRIVATE_MARKER_${id}`);
    const pin = (id: string, projectIds: string[], agentIds: string[], global: boolean, expectedRevision = 0) =>
      post("/knowledge/pins", { id, projectIds, agentIds, global, expectedRevision });
    expect((await pin("shared", ["p1", "p2"], ["a", "b"], true)).json()).toEqual({
      id: "shared",
      projectIds: ["p1", "p2"],
      agentIds: ["a", "b"],
      global: true,
      revision: 1,
    });
    expect((await pin("shared", ["p2", "p1"], ["b", "a"], true, 1)).json().revision).toBe(1);
    expect((await pin("shared", [], [], false, 0)).statusCode).toBe(409);
    expect((await pin("loose", ["foreign"], [], false)).statusCode).toBe(400);
    await pin("project", ["p1"], [], false);
    await pin("agent", [], ["a"], false);
    await pin("global", [], [], true);
    const scoped = async () => (await get("/knowledge/documents?conversationId=c")).json();
    expect((await scoped()).documents.map((doc: { id: string; sources: string[] }) => [doc.id, doc.sources])).toEqual([
      ["shared", ["project", "agent", "global"]],
      ["project", ["project"]],
      ["agent", ["agent"]],
      ["global", ["global"]],
    ]);
    const overview = (await get("/knowledge/documents?query=PRIVATE_MARKER_loose")).json();
    expect(overview.documents).toHaveLength(1);
    expect(overview.documents[0].id).toBe("loose");
    expect(await readdir(root)).toHaveLength(5);
    expect(await readFile(join(root, "shared.md"), "utf8")).toContain("PRIVATE_MARKER_shared");
    service.moveConversationProject({ conversationId: "c", expectedRevision: 0, projectId: "p3" });
    expect((await scoped()).documents.map((doc: { id: string }) => doc.id)).toEqual(["shared", "agent", "global"]);
    expect((await scoped()).documents[0].sources).toEqual(["agent", "global"]);
    expect((await pin("shared", [], [], false, 1)).json().revision).toBe(2);
    expect((await scoped()).documents.map((doc: { id: string }) => doc.id)).toEqual(["agent", "global"]);
    expect(store.conversation("c")?.cwd).toBe(directory);
    expect((await get("/knowledge/document?documentId=shared")).json().pins.revision).toBe(2);
    const accepted = await post("/executions", { id: "e1", conversationId: "c", input: "ordinary message" });
    expect(accepted.statusCode).toBe(202);
    await vi.waitFor(() => expect(starts).toHaveBeenCalledOnce());
    expect(starts.mock.calls[0]![0].execution.input).toBe("ordinary message");
  });
  it("isolates bad/symlink/oversized files and a broken root from Agent execution", async () => {
    const { service, root, directory, starts } = await setup(),
      id = randomUUID();
    service.knowledge.create(id, "# usable");
    await writeFile(join(root, `${randomUUID()}.md`), "x".repeat(1_000_001));
    await symlink(join(directory, "runtime.sqlite"), join(root, `${randomUUID()}.md`));
    await writeFile(join(root, "invalid .md"), "# invalid identity");
    const listed = await service.knowledge.list("usable");
    expect(listed.documents).toHaveLength(1);
    expect(listed.diagnostics).toHaveLength(3);
    await rename(root, root + "-preserved");
    await symlink(root + "-preserved", root);
    await expect(service.knowledge.list()).rejects.toMatchObject({ statusCode: 422 });
    expect(service.health().healthy).toBe(true);
    service.createAgent({ id: "a", engine: "codex" });
    configureFixtureAgent(service, "a");
    service.createConversation({ id: "c", agentId: "a", cwd: directory });
    service.submit({ id: "e", conversationId: "c", input: "still runs" });
    await vi.waitFor(() => expect(starts).toHaveBeenCalledOnce());
  });
  it.each(["before", "after", "third"])(
    "recovers pending edits at %s without rewriting external content",
    async (kind) => {
      const { store, service, root, path, directory } = await setup(),
        id = randomUUID();
      const created = service.knowledge.create(id, "# before");
      const actual = kind === "before" ? "# before" : kind === "after" ? "# after" : "# external";
      await writeFile(created.path, actual);
      store.createKnowledgeWrite({
        id: "pending",
        documentId: id,
        beforeHash: created.hash,
        afterHash: contentHash("# after"),
        state: "pending",
      });
      const reader = new RuntimeStorage(path);
      try {
        const restarted = new RuntimeService({
          store: reader,
          executable: process.execPath,
          agentDataDirectory: join(directory, "agents"),
          knowledgeDirectory: root,
        });
        expect(restarted.knowledge.read(id).text).toBe(actual);
        expect(reader.knowledgeWrites().find((item) => item.id === "pending")?.state).toBe(
          kind === "before" ? "not_applied" : kind === "after" ? "applied" : "conflict",
        );
      } finally {
        reader.close();
      }
    },
  );
  it("blocks engine starts on database intent failure but isolates file write failure to knowledge", async () => {
    const { service, store, starts } = await setup();
    const failedFile = vi.spyOn(KnowledgeFiles.prototype, "save").mockImplementation(() => {
      throw new Error("file IO failed");
    });
    try {
      expect(() => service.knowledge.create(randomUUID(), "# unknown")).toThrow("保存结果未确认");
    } finally {
      failedFile.mockRestore();
    }
    expect(service.health().healthy).toBe(true);
    await service.knowledge.list();
    expect(store.knowledgeWrites()[0]?.state).toBe("not_applied");
    vi.spyOn(store, "createKnowledgeWrite").mockImplementation(() => {
      throw new Error("database failed");
    });
    expect(() => service.knowledge.create(randomUUID(), "# not written")).toThrow("database failed");
    expect(service.health().healthy).toBe(false);
    expect(starts).not.toHaveBeenCalled();
  });
});
