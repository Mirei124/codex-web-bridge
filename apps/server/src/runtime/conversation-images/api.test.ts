import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import type { ConversationImageData } from "@cwb/runtime-core";
import { RuntimeService } from "../service.js";
import { buildRuntimeApi } from "../api.js";
import { configureFixtureAgent } from "../engine-configuration/test-fixture.js";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwAB/6X7cAAAAABJRU5ErkJggg==";
const gif = "R0lGODlhAQABAAAAACwAAAAAAQABAAA=";

it("uses immutable uploaded bytes for native execution and history, while a queued workspace path reads the replacement", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-image-integration-"));
  const cwd = join(root, "working");
  await mkdir(cwd);
  const store = new RuntimeStorage(join(root, "runtime.sqlite"));
  const prepared: ConversationImageData[][] = [];
  const service = new RuntimeService({
    store,
    agentDataDirectory: join(root, "agents"),
    titleFactory: () => ({ completion: Promise.resolve({ cancelled: true }), cancel: async () => {} }),
    adapterFactory: (options) => ({
      id: "codex",
      capabilities: {
        changeDirectoryInSession: false,
        insertAtToolBoundary: false,
        releaseExecutionWhileWaiting: false,
      },
      start: (request) => ({
        completion: options.prepareImages!(request).then((images) => {
          prepared.push(images);
          return { output: "fixture result" };
        }),
        cancel: async () => {},
      }),
      respondApproval: async () => {},
      respondUserInput: async () => {},
    }),
  });
  const token = "fixture-conversation-image-token-".repeat(2);
  const app = buildRuntimeApi({ service, token });
  const headers = { authorization: "Bearer " + token };
  const uploaded = randomUUID();
  const dispatch = (payload: unknown) =>
    app.inject({ method: "POST", url: "/executions", headers, payload: payload as object });
  try {
    service.createAgent({ id: "a", engine: "codex" });
    configureFixtureAgent(service, "a");
    service.setAgentPaused("a", true);
    for (const id of ["source", "other"]) service.createConversation({ id, agentId: "a", cwd });
    await writeFile(join(cwd, "workspace.png"), Buffer.from(png, "base64"));
    const upload = (data: string) =>
      app.inject({
        method: "POST",
        url: "/conversation-images/source",
        headers,
        payload: { id: uploaded, data },
      });
    expect((await upload(png)).statusCode).toBe(200);
    expect((await upload(png)).json()).toEqual({ id: uploaded });
    expect((await upload(gif)).statusCode).toBe(409);
    expect((await upload(Buffer.from("<svg/>").toString("base64"))).statusCode).toBe(415);
    const read = (conversationId: string) =>
      app.inject({
        method: "GET",
        url: `/conversation-images/${conversationId}/attempt/${uploaded}`,
        headers,
      });
    expect((await read("source")).statusCode).toBe(404);
    expect(
      (await dispatch({ id: "wrong", conversationId: "other", input: "", images: [{ kind: "upload", id: uploaded }] }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await dispatch({
          id: "unsafe",
          conversationId: "source",
          input: "",
          images: [{ kind: "workspace", path: "../escape" }],
        })
      ).statusCode,
    ).toBe(400);
    expect(store.executions()).toHaveLength(0);
    const images = [
      { kind: "workspace", path: "workspace.png" },
      { kind: "upload", id: uploaded },
    ];
    const accepted = await dispatch({ id: "attempt", conversationId: "source", input: "", images });
    expect(accepted.statusCode, accepted.body).toBe(202);
    expect(accepted.json()).toMatchObject({ status: "queued", input: "", images });
    expect(accepted.body).not.toContain(png);
    expect((await read("source")).json()).toEqual({ mimeType: "image/png", data: png });
    expect((await read("other")).statusCode).toBe(404);
    await writeFile(join(cwd, "workspace.png"), Buffer.from(gif, "base64"));
    service.setAgentPaused("a", false);
    await vi.waitFor(() => expect(store.execution("attempt")?.status).toBe("completed"));
    expect(prepared).toEqual([
      [
        { mimeType: "image/gif", data: gif },
        { mimeType: "image/png", data: png },
      ],
    ]);
    expect(store.execution("attempt")?.images).toEqual(images);
    service.setAgentPaused("a", true);
    const staged = randomUUID();
    const first = {
      id: "start-with-image",
      conversationId: "fresh",
      executionId: "fresh-execution",
      agentId: "a",
      cwd,
      input: "",
      images: [{ kind: "upload", id: staged }],
    };
    const start = (payload: object) => app.inject({ method: "POST", url: "/conversation-starts", headers, payload });
    expect((await start(first)).statusCode).toBe(400);
    expect(store.conversation("fresh")).toBeUndefined();
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/conversation-images/fresh",
          headers,
          payload: {
            id: staged,
            data: png,
            firstMessage: { requestId: first.id, executionId: first.executionId },
          },
        })
      ).statusCode,
    ).toBe(200);
    expect((await start({ ...first, id: "different-request" })).statusCode).toBe(400);
    expect(store.conversation("fresh")).toBeUndefined();
    const firstAccepted = await start(first);
    expect(firstAccepted.statusCode, firstAccepted.body).toBe(200);
    expect(firstAccepted.json()).toMatchObject({
      intent: { images: first.images, input: "" },
      execution: { id: first.executionId, status: "queued", images: first.images },
    });
    expect((await start(first)).statusCode).toBe(409);
    expect((await app.inject({ url: `/conversation-starts/${first.id}`, headers })).json()).toMatchObject({
      state: "accepted",
      intent: { images: first.images },
    });
    expect((await app.inject({ url: `/conversation-images/fresh/fresh-execution/${staged}`, headers })).json()).toEqual(
      { mimeType: "image/png", data: png },
    );
    expect(store.executions().filter((entry) => entry.conversationId === "fresh")).toHaveLength(1);
    const reopened = new RuntimeStorage(join(root, "runtime.sqlite"));
    try {
      expect(reopened.conversationImages.read("source", uploaded)?.bytes.toString("base64")).toBe(png);
    } finally {
      reopened.close();
    }
  } finally {
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});
