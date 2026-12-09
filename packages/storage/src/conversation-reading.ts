import type {
  ConversationMessageActivity,
  ConversationReading,
  RuntimeEventEnvelope,
  RuntimeServiceEvent,
  StoredExecution,
} from "@cwb/runtime-core";
import type { DatabaseConnection } from "./sqlite.js";

interface ReadingRow {
  conversation_id: string;
  activity_sequence: number;
  read_sequence: number;
  reply_sequence: number;
  reply_execution_id: string | null;
}
interface HistoricalActivity {
  sequence: number;
  conversation_id: string;
  execution_id: string | null;
  steering_id: string | null;
  has_input: number;
  has_reply: number;
}

function reading(row: ReadingRow, firstUnreadExecutionId?: string): ConversationReading {
  return {
    activitySequence: row.activity_sequence,
    readSequence: row.read_sequence,
    ...(firstUnreadExecutionId ? { firstUnreadExecutionId } : {}),
    ...(row.reply_execution_id ? { reply: { sequence: row.reply_sequence, executionId: row.reply_execution_id } } : {}),
  };
}

export function deliveredReply(execution: StoredExecution): boolean {
  return execution.status === "completed" && !!execution.output?.trim();
}

export class ConversationReadingLedger {
  constructor(private readonly db: DatabaseConnection) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS runtime_conversation_reading(
        conversation_id TEXT PRIMARY KEY REFERENCES runtime_conversations(id),
        activity_sequence INTEGER NOT NULL,
        read_sequence INTEGER NOT NULL DEFAULT 0,
        reply_sequence INTEGER NOT NULL DEFAULT 0,
        reply_execution_id TEXT
      );
      CREATE INDEX IF NOT EXISTS runtime_events_unread_reply
        ON runtime_events(json_extract(payload,'$.conversationId'),sequence)
        WHERE json_extract(payload,'$.type')='execution.stored'
          AND json_extract(payload,'$.messageActivity.kind')='reply';
    `);
  }

  initializeHistory() {
    if (this.db.prepare("SELECT 1 FROM runtime_metadata WHERE key='conversation-reading-v1'").get()) return;
    const byConversation = new Map<string, ReadingRow>();
    const inputs = new Set<string>();
    const replies = new Set<string>();
    const additions = new Set<string>();
    const nextPage = this.db.prepare(`
      SELECT sequence, json_extract(payload,'$.conversationId') AS conversation_id,
        json_extract(payload,'$.execution.id') AS execution_id,
        CASE WHEN json_extract(payload,'$.steering.state')='accepted'
          THEN json_extract(payload,'$.steering.id') END AS steering_id,
        CASE WHEN json_extract(payload,'$.execution.origin') IS NULL
          AND TRIM(json_extract(payload,'$.execution.input'),' '||CHAR(9,10,13))<>'' THEN 1 ELSE 0 END AS has_input,
        CASE WHEN json_extract(payload,'$.execution.status')='completed'
          AND TRIM(json_extract(payload,'$.execution.output'),' '||CHAR(9,10,13))<>'' THEN 1 ELSE 0 END AS has_reply
      FROM runtime_events
      WHERE sequence>? AND json_extract(payload,'$.type') IN ('execution.stored','steering.updated')
      ORDER BY sequence LIMIT 1000
    `);
    let after = 0;
    for (;;) {
      const rows = nextPage.all(after) as HistoricalActivity[];
      for (const { sequence, conversation_id, execution_id, steering_id, has_input, has_reply } of rows) {
        let replyId: string | undefined;
        let input = false;
        if (execution_id) {
          input = !!has_input && !inputs.has(execution_id);
          inputs.add(execution_id);
          if (has_reply && !replies.has(execution_id)) {
            replyId = execution_id;
            replies.add(execution_id);
          }
        } else if (steering_id && !additions.has(steering_id)) {
          input = true;
          additions.add(steering_id);
        }
        if (!input && !replyId) continue;
        const row = byConversation.get(conversation_id) ?? {
          conversation_id,
          activity_sequence: 0,
          read_sequence: 0,
          reply_sequence: 0,
          reply_execution_id: null,
        };
        row.activity_sequence = sequence;
        if (replyId) {
          row.read_sequence = sequence;
          row.reply_sequence = sequence;
          row.reply_execution_id = replyId;
        }
        byConversation.set(conversation_id, row);
      }
      if (rows.length < 1000) break;
      after = rows.at(-1)!.sequence;
    }
    const insert = this.db.prepare(`
      INSERT INTO runtime_conversation_reading
        (conversation_id,activity_sequence,read_sequence,reply_sequence,reply_execution_id)
      SELECT id,?,?,?,? FROM runtime_conversations WHERE id=?
    `);
    for (const row of byConversation.values()) {
      insert.run(
        row.activity_sequence,
        row.read_sequence,
        row.reply_sequence,
        row.reply_execution_id,
        row.conversation_id,
      );
    }
    this.db.prepare("INSERT INTO runtime_metadata(key,value) VALUES('conversation-reading-v1','1')").run();
  }

  private firstUnread(row: ReadingRow): string | undefined {
    if (row.reply_sequence <= row.read_sequence) return;
    const event = this.db
      .prepare(
        `
      SELECT json_extract(payload,'$.execution.id') AS executionId FROM runtime_events
      WHERE json_extract(payload,'$.conversationId')=? AND sequence>? AND sequence<=?
        AND json_extract(payload,'$.type')='execution.stored'
        AND json_extract(payload,'$.messageActivity.kind')='reply'
      ORDER BY sequence LIMIT 1
    `,
      )
      .get(row.conversation_id, row.read_sequence, row.reply_sequence) as { executionId: string } | undefined;
    return event?.executionId ?? row.reply_execution_id ?? undefined;
  }

  read(conversationId: string): ConversationReading | undefined {
    const row = this.db
      .prepare("SELECT * FROM runtime_conversation_reading WHERE conversation_id=?")
      .get(conversationId) as ReadingRow | undefined;
    return row ? reading(row, this.firstUnread(row)) : undefined;
  }

  all(): Map<string, ConversationReading> {
    const rows = this.db.prepare("SELECT * FROM runtime_conversation_reading").all() as ReadingRow[];
    return new Map(rows.map((row) => [row.conversation_id, reading(row, this.firstUnread(row))]));
  }

  note(conversationId: string, sequence: number, activity: ConversationMessageActivity): void {
    const replyId = activity.kind === "reply" ? activity.executionId : null;
    this.db
      .prepare(
        `
      INSERT INTO runtime_conversation_reading (conversation_id,activity_sequence,reply_sequence,reply_execution_id)
      VALUES (?,?,?,?)
      ON CONFLICT(conversation_id) DO UPDATE SET
        activity_sequence=excluded.activity_sequence,
        reply_sequence=MAX(reply_sequence,excluded.reply_sequence),
        reply_execution_id=COALESCE(excluded.reply_execution_id,reply_execution_id)
    `,
      )
      .run(conversationId, sequence, replyId ? sequence : 0, replyId);
  }

  hasReply(conversationId: string, through: number): boolean {
    const row = this.db.prepare("SELECT payload FROM runtime_events WHERE sequence=?").get(through) as
      { payload: string } | undefined;
    if (!row) return false;
    const event = JSON.parse(row.payload) as RuntimeServiceEvent;
    return (
      event.type === "execution.stored" &&
      event.conversationId === conversationId &&
      event.messageActivity?.kind === "reply"
    );
  }

  mark(
    conversationId: string,
    through: number,
    emit: (event: RuntimeServiceEvent) => RuntimeEventEnvelope,
  ): RuntimeEventEnvelope | undefined {
    const result = this.db
      .prepare("UPDATE runtime_conversation_reading SET read_sequence=? WHERE conversation_id=? AND read_sequence<?")
      .run(through, conversationId, through);
    return result.changes ? emit({ type: "conversation.read", conversationId, through }) : undefined;
  }
}
