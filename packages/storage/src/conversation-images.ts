import type { SqliteDatabase } from "./sqlite.js";
import type { ConversationImageMime, FirstImageTarget } from "@cwb/runtime-core";

export class ConversationImageLedger {
  constructor(private readonly db: SqliteDatabase["db"]) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS runtime_conversation_images (
        conversation_id TEXT NOT NULL REFERENCES runtime_conversations(id),
        id TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        bytes BLOB NOT NULL,
        PRIMARY KEY(conversation_id, id)
      );
      CREATE TABLE IF NOT EXISTS runtime_first_message_images (
        request_id TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        execution_id TEXT NOT NULL,
        id TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        bytes BLOB NOT NULL,
        PRIMARY KEY(request_id, conversation_id, execution_id, id)
      );
    `);
  }

  put(conversationId: string, id: string, mimeType: ConversationImageMime, bytes: Buffer) {
    this.db
      .prepare("INSERT OR IGNORE INTO runtime_conversation_images(conversation_id,id,mime_type,bytes) VALUES(?,?,?,?)")
      .run(conversationId, id, mimeType, bytes);
    const original = this.read(conversationId, id);
    return !!original && original.mimeType === mimeType && original.bytes.equals(bytes);
  }

  stage(
    input: FirstImageTarget & { conversationId: string },
    id: string,
    mimeType: ConversationImageMime,
    bytes: Buffer,
  ) {
    const identity = [input.requestId, input.conversationId, input.executionId, id];
    this.db
      .prepare(
        "INSERT OR IGNORE INTO runtime_first_message_images(request_id,conversation_id,execution_id,id,mime_type,bytes) VALUES(?,?,?,?,?,?)",
      )
      .run(...identity, mimeType, bytes);
    const original = this.db
      .prepare(
        "SELECT mime_type AS mimeType,bytes FROM runtime_first_message_images WHERE request_id=? AND conversation_id=? AND execution_id=? AND id=?",
      )
      .get(...identity) as { mimeType: ConversationImageMime; bytes: Buffer } | undefined;
    return !!original && original.mimeType === mimeType && original.bytes.equals(bytes);
  }

  hasStaged(input: FirstImageTarget & { conversationId: string }, id: string) {
    return !!this.db
      .prepare(
        "SELECT 1 FROM runtime_first_message_images WHERE request_id=? AND conversation_id=? AND execution_id=? AND id=?",
      )
      .get(input.requestId, input.conversationId, input.executionId, id);
  }

  claim(input: FirstImageTarget & { conversationId: string }, ids: readonly string[]) {
    const target = [input.requestId, input.conversationId, input.executionId];
    const promote = this.db.prepare(
      "INSERT INTO runtime_conversation_images(conversation_id,id,mime_type,bytes) SELECT conversation_id,id,mime_type,bytes FROM runtime_first_message_images WHERE request_id=? AND conversation_id=? AND execution_id=? AND id=?",
    );
    for (const id of ids)
      if (promote.run(...target, id).changes !== 1) throw Error("Missing staged first-message image");
    this.db
      .prepare("DELETE FROM runtime_first_message_images WHERE request_id=? AND conversation_id=? AND execution_id=?")
      .run(...target);
  }
  has(conversationId: string, id: string) {
    return !!this.db
      .prepare("SELECT 1 FROM runtime_conversation_images WHERE conversation_id=? AND id=?")
      .get(conversationId, id);
  }

  read(conversationId: string, id: string) {
    return this.db
      .prepare("SELECT mime_type AS mimeType, bytes FROM runtime_conversation_images WHERE conversation_id=? AND id=?")
      .get(conversationId, id) as { mimeType: ConversationImageMime; bytes: Buffer } | undefined;
  }
}
