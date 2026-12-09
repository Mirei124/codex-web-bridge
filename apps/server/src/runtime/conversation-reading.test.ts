import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import type { Conversation, RuntimeEventEnvelope } from "@cwb/runtime-core";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { buildRuntimeApi } from "./api.js";
import { RuntimeService } from "./service.js";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
const token = "fixture-conversation-reading-bearer-0001";
const headers = { authorization: `Bearer ${token}` };
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "cwb-conversation-reading-"));
  const path = join(root, "data.sqlite");
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const store = new RuntimeStorage(path);
  const service = new RuntimeService({ store, agentDataDirectory: join(root, "agents") });
  const app = buildRuntimeApi({ service, token });
  cleanup.push(async () => {
    await app.close();
    await service.stopOwnedExecutions();
    store.close();
  });
  store.createAgent({ id: "agent", engine: "codex" });
  for (const id of ["a", "b"]) store.createConversation({ id, agentId: "agent", cwd: root });
  const send = (id: string, conversationId: string) =>
    store.createExecution({ id, conversationId, agentId: "agent", status: "queued", attempts: 0, input: "Question" });
  const finish = (id: string, output: string) =>
    store.saveExecution({ ...store.execution(id)!, status: "completed", attempts: 1, output });
  const snapshot = async (): Promise<Conversation[]> =>
    (await app.inject({ url: "/snapshot", headers })).json().conversations;
  const read = (conversationId: string, through: number) =>
    app.inject({ method: "POST", url: "/conversation-read", headers, payload: { conversationId, through } });
  return { store, service, app, path, send, finish, snapshot, read };
}
it("orders by accepted messages and completed replies, streams without marking unread and shares an exact durable read cursor", async () => {
  const f = await setup();
  const firstInput = f.send("one", "a").sequence;
  const newerInput = f.send("two", "b").sequence;
  expect(newerInput).toBeGreaterThan(firstInput);

  f.store.appendOutput("one", "First streaming text");
  f.store.appendOutput("one", " plus more");
  expect((await f.snapshot()).map((value) => value.reading)).toEqual([
    { activitySequence: firstInput, readSequence: 0 },
    { activitySequence: newerInput, readSequence: 0 },
  ]);
  expect((await f.read("a", firstInput)).statusCode).toBe(409);

  const oldReply = f.finish("one", "First streaming text plus more").sequence;
  expect((await f.snapshot())[0]!.reading).toEqual({
    activitySequence: oldReply,
    firstUnreadExecutionId: "one",
    reply: { sequence: oldReply, executionId: "one" },
    readSequence: 0,
  });
  f.finish("one", "Same reply, stored again");
  expect((await f.snapshot())[0]!.reading?.activitySequence).toBe(oldReply);
  f.send("three", "a");
  const latestReply = f.finish("three", "New complete reply").sequence;
  const foreignReply = f.finish("two", "Other conversation").sequence;
  expect((await f.snapshot())[0]!.reading?.firstUnreadExecutionId).toBe("one");
  const events: RuntimeEventEnvelope[] = [];
  f.service.subscribe((event) => events.push(event));
  expect((await f.read("a", foreignReply)).statusCode).toBe(409);
  expect((await f.read("a", oldReply)).statusCode).toBe(200);
  expect((await f.snapshot())[0]!.reading).toMatchObject({ readSequence: oldReply, firstUnreadExecutionId: "three" });
  expect((await f.read("a", latestReply)).statusCode).toBe(200);
  expect((await f.read("a", oldReply)).statusCode).toBe(200);
  expect(events.map(({ event }) => event)).toEqual([
    { type: "conversation.read", conversationId: "a", through: oldReply },
    { type: "conversation.read", conversationId: "a", through: latestReply },
  ]);
  const stored = new RuntimeStorage(f.path);
  try {
    expect(stored.reading.read("a")).toEqual({
      activitySequence: latestReply,
      reply: { sequence: latestReply, executionId: "three" },
      readSequence: latestReply,
    });
  } finally {
    stored.close();
  }
  expect((await f.snapshot())[1]!.reading?.readSequence).toBe(0);
  expect(
    (
      await f.app.inject({
        method: "POST",
        url: "/conversation-read",
        headers,
        payload: { conversationId: "a", through: "1" },
      })
    ).statusCode,
  ).toBe(400);
});
