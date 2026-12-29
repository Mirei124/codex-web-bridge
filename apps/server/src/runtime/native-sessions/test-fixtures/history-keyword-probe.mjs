import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function verifyClaudeHistoryKeywords(runtime, cwd, other) {
  const api = runtime.nativeHistory;
  const folder = join(process.env.CLAUDE_CONFIG_DIR, "projects", "keyword-fixture");
  await mkdir(folder);
  const image = (size) => ({
    type: "image",
    source: { type: "base64", media_type: "image/png", data: "A".repeat(size) },
  });
  const text = (text) => ({ type: "text", text });
  async function fixture(content, { cwd: directory = cwd, title, extra, prefix, size, sequence = 0 } = {}) {
    const id = randomUUID();
    const item = (content, fields = {}) => ({
      type: "user",
      uuid: randomUUID(),
      parentUuid: null,
      sessionId: id,
      cwd: directory,
      timestamp: "2026-12-29T00:00:00.000Z",
      version: "2.1.358",
      isSidechain: false,
      message: { role: "user", content },
      ...fields,
    });
    const rows = [
      ...(prefix ? [item(prefix.content, prefix.fields)] : []),
      item(content ?? [text("NS26_BUDGET"), image(size)]),
      ...(extra ? [item(extra)] : []),
      ...(title ? [{ type: "custom-title", customTitle: title, sessionId: id }] : []),
    ];
    const path = join(folder, id + ".jsonl");
    await writeFile(path, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
    await utimes(path, 1_800_000_000 + sequence, 1_800_000_000 + sequence);
    return id;
  }

  const first = await fixture([image(96 * 1024), text("NS26_FIND_FIRST")], { title: "Explicit title" });
  const reversed = await fixture([text("NS26_FIND_FIRST REVERSED"), image(96 * 1024)]);
  await fixture([image(96 * 1024), text("NS26_FIND_FIRST OTHER")], { cwd: other });
  await fixture([image(96 * 1024)], { extra: "NS26_FIND_FIRST FOLLOW_UP" });
  await fixture([image(96 * 1024)], {
    prefix: { content: [text("NS26_FIND_FIRST META")], fields: { isMeta: true } },
  });
  await fixture([image(96 * 1024)], {
    prefix: { content: [{ type: "tool_result", content: "NS26_FIND_FIRST TOOL" }], fields: {} },
  });
  const unauthenticated = await fixture([image(96 * 1024)], {
    prefix: { content: [image(96 * 1024), text("NS26_FIND_FIRST WRONG_SESSION")], fields: { sessionId: randomUUID() } },
  });
  const find = (query, cursor) => api.list({ engine: "claude", cwd, query, cursor, limit: 20 });
  const regular = await find("");
  assert.equal(regular.entries.find(({ nativeId }) => nativeId === first)?.firstPrompt, "");
  const found = await find("ns26_find_first");
  assert.deepEqual(new Set(found.entries.map(({ nativeId }) => nativeId)), new Set([first, reversed]));
  assert.equal(found.entries.find(({ nativeId }) => nativeId === first).title, "Explicit title");
  assert.equal(found.entries.find(({ nativeId }) => nativeId === first).firstPrompt, "NS26_FIND_FIRST");
  assert(!found.entries.some(({ nativeId }) => nativeId === unauthenticated));

  const overlong = await fixture([text("NS26_TOO_LONG"), image(8 * 1024 * 1024)]);
  assert(!(await find("NS26_TOO_LONG")).entries.some(({ nativeId }) => nativeId === overlong));

  const budgetRecords = [];
  for (let sequence = 1; sequence <= 5; sequence++)
    budgetRecords.unshift(
      await fixture([text(sequence === 1 ? "NS26_BUDGET NS26_PAGE_TAIL" : "NS26_BUDGET"), image(7 * 1024 * 1024)], {
        sequence,
      }),
    );
  // Put four of the large records at the end of the first SDK page to exercise a boundary pause.
  for (let sequence = 10; sequence < 46; sequence++) await fixture("An unrelated short prompt", { sequence });
  const page1 = await find("NS26_BUDGET");
  assert.deepEqual(
    page1.entries.map(({ nativeId }) => nativeId),
    budgetRecords.slice(0, 4),
  );
  assert(page1.nextCursor);
  const page2 = await find("NS26_BUDGET", page1.nextCursor);
  assert.deepEqual(
    page2.entries.map(({ nativeId }) => nativeId),
    budgetRecords.slice(4),
  );
}
