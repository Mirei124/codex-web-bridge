import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { RuntimeStorage } from "./runtime.js";
import { SqliteDatabase } from "./sqlite.js";

it("backfills previous message activity as read and leaves later replies unread after migration", () => {
  const directory = mkdtempSync(join(tmpdir(), "cwb-reading-migration-"));
  const path = join(directory, "data.sqlite");
  try {
    const initial = new RuntimeStorage(path);
    initial.createAgent({ id: "a", engine: "codex" });
    initial.createConversation({ id: "c", agentId: "a", cwd: directory });
    initial.createExecution({
      id: "older",
      agentId: "a",
      conversationId: "c",
      status: "queued",
      input: "hello",
      attempts: 0,
    });
    const earlierReply = initial.saveExecution({
      ...initial.execution("older")!,
      status: "completed",
      output: "world",
    }).sequence;
    const latestInput = initial.createExecution({
      id: "later",
      agentId: "a",
      conversationId: "c",
      status: "queued",
      input: "hello again",
      attempts: 0,
    }).sequence;
    initial.appendOutput("later", "Old partial reply");
    initial.close();
    const db = new SqliteDatabase(path);
    db.db.exec(
      "DROP TABLE runtime_conversation_reading; DELETE FROM runtime_metadata WHERE key='conversation-reading-v1'",
    );
    db.close();
    const migrated = new RuntimeStorage(path);
    try {
      expect(migrated.reading.read("c")).toEqual({
        activitySequence: latestInput,
        readSequence: earlierReply,
        reply: { sequence: earlierReply, executionId: "older" },
      });
      const delivered = migrated.saveExecution({
        ...migrated.execution("later")!,
        status: "completed",
        output: "New final reply",
      }).sequence;
      expect(migrated.reading.read("c")).toEqual({
        activitySequence: delivered,
        readSequence: earlierReply,
        firstUnreadExecutionId: "later",
        reply: { sequence: delivered, executionId: "later" },
      });
    } finally {
      migrated.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
