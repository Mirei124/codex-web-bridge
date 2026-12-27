import { expect, it } from "vitest";
import { RuntimeStorage } from "./runtime.js";
import type { RuntimeTraceItem } from "@cwb/runtime-core";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteDatabase } from "./sqlite.js";
const base: Omit<RuntimeTraceItem, "firstObservedAt"> = {
  conversationId: "c",
  agentId: "a",
  executionId: "e",
  attempt: 1,
  nativeThreadId: "n",
  nativeTurnId: "t",
  itemId: "i",
  revision: 1,
  kind: "tool",
  toolKind: "command",
  state: "running",
  input: "safe input",
  observedAt: "2026-11-17T00:00:00.000Z",
  truncatedFields: [],
};
function fixture(path = ":memory:") {
  const store = new RuntimeStorage(path);
  store.createAgent({ id: "a", engine: "codex" });
  store.createConversation({ id: "c", agentId: "a", cwd: "/tmp" });
  store.createConversation({ id: "other", agentId: "a", cwd: "/tmp" });
  store.createExecution({ id: "e", conversationId: "c", agentId: "a", input: "start", status: "running", attempts: 1 });
  return store;
}
it("bounds a multi-execution page by transfer bytes without losing the remaining cursor range", () => {
  const store = fixture();
  try {
    for (let e = 0; e < 3; e++) {
      const executionId = `large-${e}`;
      store.createExecution({
        id: executionId,
        conversationId: "c",
        agentId: "a",
        input: "fixture",
        status: "completed",
        attempts: 1,
      });
      for (let i = 0; i < 10; i++)
        store.traces.save(
          { ...base, executionId, itemId: `item-${i}`, input: "i ".repeat(15000), output: "o ".repeat(30000) },
          `event-${i}`,
        );
    }
    const first = store.traces.page("c", { limit: 100 });
    expect(first.hasMore).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(first))).toBeLessThan(2 * 1024 * 1024);
    const rest = store.traces.page("c", { limit: 100, after: first.sequence, through: first.snapshotSequence });
    expect(rest.hasMore).toBe(false);
    expect(first.items.length + rest.items.length).toBe(30);
  } finally {
    store.close();
  }
});
it("deduplicates event/item identities, keeps originals on conflicts and preserves status-only completion details", () => {
  const store = fixture();
  try {
    const first = store.traces.save(base, "one")!;
    expect(first.event.type).toBe("trace.updated");
    expect(store.traces.save({ ...base, revision: 2, input: "wrong duplicate" }, "one")).toBeUndefined();
    expect(store.traces.save({ ...base, input: "same revision conflict" }, "two")).toBeUndefined();
    store.traces.save(
      {
        ...base,
        revision: 2,
        input: undefined,
        state: "completed",
        exitCode: 0,
        timing: {
          source: "engine",
          durationMs: 12,
          observedWindow: { startedAt: "2026-11-17T00:00:00.000Z", finishedAt: "2026-11-17T00:00:00.015Z" },
        },
      },
      "done",
    );
    const page = store.traces.page("c");
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.item).toMatchObject({
      input: "safe input",
      state: "completed",
      exitCode: 0,
      revision: 2,
      timing: {
        source: "engine",
        durationMs: 12,
        observedWindow: { startedAt: "2026-11-17T00:00:00.000Z", finishedAt: "2026-11-17T00:00:00.015Z" },
      },
    });
    expect(store.traces.save({ ...base, revision: 3, state: "running" }, "late")).toBeUndefined();
    expect(store.traces.page("other").items).toEqual([]);
    expect(store.traces.page("c", { after: first.sequence }).items[0]?.item.revision).toBe(2);
    expect(JSON.stringify(store.eventsAfter(0, 100))).not.toContain("safe input");
  } finally {
    store.close();
  }
});
it("pages stable bounds and allows newer projections to be fetched after that boundary", () => {
  const store = fixture();
  try {
    expect(store.traces.page("c").availability).toBe("unavailable");
    for (let index = 0; index < 3; index++) store.traces.save({ ...base, itemId: `i${index}` }, `event${index}`);
    const first = store.traces.page("c", { limit: 1 });
    expect(first.hasMore).toBe(true);
    store.traces.save({ ...base, itemId: "i1", revision: 2, output: "latest" }, "changed");
    const remaining = store.traces.page("c", { after: first.sequence, through: first.snapshotSequence, limit: 100 });
    expect(remaining.hasMore).toBe(false);
    expect(remaining.items.map((row) => row.item.itemId)).toEqual(["i2"]);
    expect(store.traces.page("c", { after: first.snapshotSequence }).items[0]?.item.output).toBe("latest");
    expect(() => store.traces.page("c", { through: store.latestSequence() + 1 })).toThrow();
  } finally {
    store.close();
  }
});
it("caps items and body bytes while retaining terminal state after the update budget is reached", () => {
  const store = fixture();
  try {
    for (let index = 0; index < 257; index++)
      store.traces.save({ ...base, itemId: `item${index}`, output: "x ".repeat(8192) }, `event${index}`);
    const page = store.traces.page("c", { limit: 100 });
    expect(page.limited).toBe(true);
    expect(page.items).toHaveLength(100);
    let total = 0,
      after = 0;
    do {
      const part = store.traces.page("c", { after, limit: 100 });
      for (const row of part.items)
        total += Buffer.byteLength(row.item.input ?? "") + Buffer.byteLength(row.item.output ?? "");
      after = part.sequence;
      if (!part.hasMore) break;
    } while (true);
    expect(total).toBeLessThanOrEqual(1024 * 1024);
    for (let revision = 2; revision < 2200; revision++)
      store.traces.save({ ...base, itemId: "item0", revision }, `tick${revision}`);
    expect(
      store.traces.save({ ...base, itemId: "item0", revision: 3000, state: "completed" }, "finished")?.event.type,
    ).toBe("trace.updated");
    const item = store.traces.page("c", { after: store.latestSequence() - 1 }).items[0]?.item;
    expect(item?.state).toBe("completed");
  } finally {
    store.close();
  }
});
it("commits the item/event keys atomically and reads persisted observations unchanged after restart", () => {
  const root = mkdtempSync(join(tmpdir(), "cwb-trace-ledger-")),
    path = join(root, "runtime.sqlite"),
    store = fixture(path),
    external = new SqliteDatabase(path);
  try {
    external.db.exec(
      "CREATE TRIGGER reject_trace BEFORE INSERT ON runtime_events WHEN json_extract(NEW.payload,'$.type')='trace.updated' BEGIN SELECT RAISE(ABORT,'forced trace event failure'); END",
    );
    const before = store.latestSequence();
    expect(() => store.traces.save(base, "event")).toThrow("forced trace event failure");
    expect(store.latestSequence()).toBe(before);
    expect(store.traces.page("c").availability).toBe("unavailable");
    external.db.exec("DROP TRIGGER reject_trace");
    store.traces.save(base, "event");
  } finally {
    external.close();
    store.close();
  }
  try {
    const reopened = new RuntimeStorage(path);
    try {
      expect(reopened.traces.page("c").items[0]?.item).toMatchObject({
        input: "safe input",
        firstObservedAt: base.observedAt,
      });
      expect(reopened.traces.save({ ...base, revision: 2, input: "replay" }, "event")).toBeUndefined();
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
it("projects existing journal activity only on opt-in and paginates resolved interactions without raw parameters", () => {
  const store = fixture();
  try {
    const request = {
      executionId: "e",
      conversationId: "c",
      requestId: 1,
      method: "item/tool/requestUserInput",
      kind: "input" as const,
      attempt: 1,
      nativeTurnId: "t",
      params: { questions: [{ question: "Which option?" }], secret: "private-do-not-project" },
    };
    store.savePending(request);
    store.traces.save(base, "tool");
    store.transitionPending("e", 1, ["pending"], "responding", { kind: "input" });
    store.acceptInputResponse("e", 1, 1, "t");
    store.resolvePending("e", 1);
    for (let id = 2; id < 260; id++) {
      store.savePending({ ...request, requestId: id });
      store.resolvePending("e", id);
    }
    expect(store.pending()).toHaveLength(0);
    expect(store.traces.page("c").activity).toBeUndefined();
    const first = store.traces.page("c", { activity: 1 });
    expect(first.hasMore).toBe(true);
    expect(first.activity).toHaveLength(512);
    const rest = store.traces.page("c", { activity: 1, after: first.sequence, through: first.snapshotSequence });
    expect(rest.hasMore).toBe(false);
    const rows = [...first.activity!, ...rest.activity!];
    expect(rows.map((event) => event.sequence)).toEqual(
      [...new Set(rows.map((event) => event.sequence))].sort((a, b) => a - b),
    );
    expect(rows.slice(0, 6)).toMatchObject([
      { kind: "input" },
      { kind: "request", state: "pending", summary: "Which option?" },
      { kind: "tool", itemId: "i" },
      { kind: "request", state: "responding" },
      { kind: "request", state: "submitted", responseAccepted: true },
      { kind: "request", state: "resolved" },
    ]);
    expect(JSON.stringify(rows)).not.toContain("private-do-not-project");
    expect(store.traces.page("other", { activity: 1 }).activity).toEqual([]);
  } finally {
    store.close();
  }
});

it("keeps unavailable and redacted previews private and stable across reopen and subsequent rotation", () => {
  const directory = mkdtempSync(join(tmpdir(), "cwb-trace-previews-"));
  const path = join(directory, "runtime.sqlite");
  const store = fixture(path);
  store.traces.initializePreviews(() => store.traces.savePreview("background", "e", null));
  store.traces.savePreview("prompt", "c", { text: 'Example first / a"second', truncated: true });
  store.close();
  const restarted = new RuntimeStorage(path);
  try {
    restarted.traces.initializePreviews(() => {
      throw new Error("already initialized");
    });
    restarted.traces.savePreview("background", "e", { text: "Unverified", truncated: false });
    expect(restarted.traces.preview("background", "e")).toBeNull();
    restarted.traces.preservePreviews(
      ["first", 'a"second'],
      (text) => text.replace(/first|a"second/g, "[REDACTED]"),
      () => {},
    );
    expect(restarted.traces.preview("prompt", "c")).toEqual({
      text: "Example [REDACTED] / [REDACTED]",
      truncated: true,
    });
    expect(restarted.traces.page("c")).not.toHaveProperty("context");
    expect(JSON.stringify(restarted.eventsAfter(0, 100))).not.toContain("Example");
  } finally {
    restarted.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
