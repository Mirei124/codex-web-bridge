import type { ConversationImageMime, GroupImageTarget, GroupAttachmentSource } from "@cwb/runtime-core";
import type { SqliteDatabase } from "./sqlite.js";

interface GroupImageRow {
  readonly mimeType: ConversationImageMime;
  readonly original: Uint8Array;
  readonly thumbnail: Uint8Array;
}

const key = ({ groupId, messageId, imageId }: GroupImageTarget) => [groupId, messageId, imageId] as const;

export class GroupImagesLedger {
  constructor(private readonly db: SqliteDatabase["db"]) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS runtime_group_attachment_sources (
        group_id TEXT NOT NULL, message_id TEXT NOT NULL, payload TEXT NOT NULL,
        PRIMARY KEY(group_id,message_id)
      );
      CREATE TABLE IF NOT EXISTS runtime_group_images (
        group_id TEXT NOT NULL, message_id TEXT NOT NULL, image_id TEXT NOT NULL,
        mime_type TEXT NOT NULL, original BLOB NOT NULL, thumbnail BLOB NOT NULL,
        PRIMARY KEY(group_id,message_id,image_id)
      );
    `);
  }

  stage(input: GroupImageTarget, value: { mimeType: ConversationImageMime; original: Buffer; thumbnail: Buffer }) {
    this.db
      .prepare(
        "INSERT OR IGNORE INTO runtime_group_images(group_id,message_id,image_id,mime_type,original,thumbnail) VALUES(?,?,?,?,?,?)",
      )
      .run(...key(input), value.mimeType, value.original, value.thumbnail);
    const saved = this.read(input);
    return (
      saved?.mimeType === value.mimeType &&
      Buffer.from(saved.original).equals(value.original) &&
      Buffer.from(saved.thumbnail).equals(value.thumbnail)
    );
  }

  has(target: GroupImageTarget): boolean {
    return !!this.db
      .prepare("SELECT 1 FROM runtime_group_images WHERE group_id=? AND message_id=? AND image_id=?")
      .get(...key(target));
  }

  read(target: GroupImageTarget): GroupImageRow | undefined {
    return this.db
      .prepare(
        "SELECT mime_type AS mimeType,original,thumbnail FROM runtime_group_images WHERE group_id=? AND message_id=? AND image_id=?",
      )
      .get(...key(target)) as GroupImageRow | undefined;
  }

  thumbnail(target: GroupImageTarget): Uint8Array | undefined {
    const row = this.db
      .prepare("SELECT thumbnail FROM runtime_group_images WHERE group_id=? AND message_id=? AND image_id=?")
      .get(...key(target)) as Pick<GroupImageRow, "thumbnail"> | undefined;
    return row?.thumbnail;
  }

  saveSources(groupId: string, messageId: string, sources: readonly GroupAttachmentSource[]) {
    if (sources.length)
      this.db
        .prepare("INSERT INTO runtime_group_attachment_sources(group_id,message_id,payload) VALUES(?,?,?)")
        .run(groupId, messageId, JSON.stringify(sources));
  }

  sources(groupId: string, messageId: string): GroupAttachmentSource[] {
    const row = this.db
      .prepare("SELECT payload FROM runtime_group_attachment_sources WHERE group_id=? AND message_id=?")
      .get(groupId, messageId) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : [];
  }

  claim(groupId: string, messageId: string, imageIds: readonly string[]) {
    const remove = this.db.prepare("DELETE FROM runtime_group_images WHERE group_id=? AND message_id=? AND image_id=?");
    const selected = new Set(imageIds);
    const staged = this.db
      .prepare("SELECT image_id AS id FROM runtime_group_images WHERE group_id=? AND message_id=?")
      .all(groupId, messageId) as { id: string }[];
    for (const { id } of staged) if (!selected.has(id)) remove.run(groupId, messageId, id);
  }
}
