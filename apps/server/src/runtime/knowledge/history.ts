import { randomUUID } from "node:crypto";
import {
  emptyKnowledgePins,
  isKnowledgeHistoryRequest,
  knowledgeFolder,
  sameKnowledgePins,
  type KnowledgeDocument,
  type KnowledgeActor,
  type KnowledgeHistoryResult,
  type KnowledgePins,
  type KnowledgeVersion,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { knowledgeTitle, type KnowledgeFiles } from "../knowledge-files.js";
import { RuntimeServiceError } from "../service-errors.js";
import { MarkdownConflict } from "../markdown-files.js";

type Intent = ReturnType<RuntimeStorage["knowledgeHistory"]["intents"]>[number];
type Head = NonNullable<ReturnType<RuntimeStorage["knowledgeHistory"]["byKey"]>>;
const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";

export class KnowledgeHistory {
  constructor(
    private readonly store: RuntimeStorage,
    private readonly files: KnowledgeFiles,
    private readonly write: <T>(operation: () => T) => T,
  ) {}

  recover() {
    for (const intent of this.ledger.intents()) {
      if (intent.committed) {
        this.cleanup(intent);
        continue;
      }
      const head = this.ledger.byKey(intent.key);
      if (!head || head.last.version !== intent.originalVersion) {
        this.write(() => this.ledger.finish(intent.key));
        continue;
      }
      let destination: KnowledgeDocument | undefined;
      let backup: KnowledgeDocument | undefined;
      let owned = false;
      try {
        if (intent.result) {
          destination = this.readIfPresent(intent.result.id);
          owned = !!(destination && intent.proofId && this.files.ownsPublication(destination.id, intent.proofId));
        }
        if (intent.backupId) {
          const candidate = this.readIfPresent(intent.backupId);
          if (candidate && this.files.identity(intent.backupId) === intent.sourceIdentity) backup = candidate;
        }
      } catch {
        // An unreadable file is an unknown outcome. Its intent remains available for later reconciliation.
        continue;
      }
      if (
        intent.result &&
        owned &&
        destination?.hash === intent.result.hash &&
        (!intent.backupId || backup?.hash === head.last.hash)
      ) {
        this.commitResult(head, destination, intent.result.pins, intent);
      } else if (!intent.result && backup?.hash === head.last.hash) {
        this.write(() => {
          this.recycle(head, intent.writer ?? { actor: "user" });
          this.ledger.committed(intent);
        });
      } else {
        if (backup && intent.backupId) {
          try {
            this.files.releaseBackup(intent.backupId, backup.hash, head.last.id);
          } catch {
            /* A recreated source takes precedence. Leave a visible Markdown recovery copy. */
          }
        }
        this.cleanup({ ...intent, backupId: undefined });
        continue;
      }
      this.cleanup(intent);
    }
  }

  private cleanup(intent: Intent) {
    try {
      if (intent.proofId) this.files.releaseProof(intent.proofId);
      if (intent.backupId) this.files.releaseBackup(intent.backupId, intent.originalHash);
    } catch (error) {
      if (!absent(error)) return;
    }
    this.write(() => this.ledger.finish(intent.key));
  }

  private readIfPresent(id: string) {
    try {
      return this.files.read(id);
    } catch (error) {
      if (absent(error)) return;
      throw error;
    }
  }

  private backupId(id: string) {
    const folder = knowledgeFolder(id);
    return `${folder ? folder + "/" : ""}恢复副本-${randomUUID()}`;
  }

  private begin(intent: Intent) {
    this.write(() => this.ledger.start(intent));
  }

  private get ledger() {
    return this.store.knowledgeHistory;
  }

  observe(document: KnowledgeDocument, writer: KnowledgeActor): KnowledgeDocument {
    const pins = this.store.knowledgeDocumentPins(document.id) ?? emptyKnowledgePins;
    const old = this.ledger.byPath(document.id);
    const head =
      old?.last.hash === document.hash && sameKnowledgePins(old.last.pins, pins)
        ? old
        : this.write(() => this.snapshot(old?.key ?? randomUUID(), document, pins, writer));
    return { ...document, pins, historyKey: head.key, version: head.last.version };
  }

  private snapshot(
    key: string,
    document: Pick<KnowledgeDocument, "id" | "hash" | "text">,
    pins: KnowledgePins,
    writer: KnowledgeActor,
  ): Head {
    const last: KnowledgeVersion = {
      version: randomUUID(),
      id: document.id,
      hash: document.hash,
      text: document.text,
      title: knowledgeTitle(document.text),
      pins,
      ...writer,
      at: Date.now(),
    };
    const head = { key, last };
    this.ledger.save(head, true);
    return head;
  }

  missing(id: string) {
    const old = this.ledger.byPath(id);
    if (!old) return;
    this.write(() => this.recycle(old, { actor: "external" }));
  }

  private recycle(head: Head, writer: KnowledgeActor) {
    this.store.deleteKnowledgePins(head.last.id);
    this.ledger.save({ ...head, deleted: { at: Date.now(), by: writer.actor, agentId: writer.agentId } }, false);
  }

  observePath(id: string) {
    let document: KnowledgeDocument;
    try {
      document = this.files.read(id);
    } catch (error) {
      if (absent(error)) this.missing(id);
      return;
    }
    this.observe(document, { actor: "external" });
  }

  scanKnown() {
    for (const id of this.ledger.paths()) {
      let exists: boolean;
      try {
        exists = this.files.exists(id);
      } catch {
        continue;
      }
      if (!exists) this.missing(id);
    }
  }

  private requireHead(key: string): Head {
    const head = this.ledger.byKey(key);
    if (!head) throw new RuntimeServiceError("文档历史不存在。", 404);
    if (!head.deleted) this.observePath(head.last.id);
    return this.ledger.byKey(key)!;
  }

  toolHead(key: string) {
    const { last } = this.requireHead(key);
    const { text: _text, ...info } = last;
    return info;
  }

  private requireVersion(head: Head, id: string): KnowledgeVersion {
    const version = this.ledger.version(head.key, id);
    if (!version) throw new RuntimeServiceError("该版本不存在。", 404);
    return version;
  }

  private installPins(id: string, pins: KnowledgePins) {
    this.store.deleteKnowledgePins(id);
    if (pins.revision || !sameKnowledgePins(pins, emptyKnowledgePins)) this.store.saveKnowledgePins(id, 0, pins);
  }

  command(input: unknown, assertWritable: () => void, writer: KnowledgeActor): KnowledgeHistoryResult {
    this.recover();
    if (!isKnowledgeHistoryRequest(input)) throw new RuntimeServiceError("知识库历史操作无效。", 400);
    if (writer.actor === "agent" && (input.action === "purge" || input.action === "clear"))
      throw new RuntimeServiceError("Agent 不能永久删除历史或文档。", 403);
    if (input.action === "trash") {
      this.scanKnown();
      return {
        trash: this.ledger.trash().map(({ key, last, deleted, legacyHeadingPrefix }) => ({
          key,
          last: legacyHeadingPrefix === undefined ? last : { ...last, title: knowledgeTitle(legacyHeadingPrefix) },
          deletedAt: deleted!.at,
          deletedBy: deleted!.by,
          ...(deleted!.agentId ? { deletedByAgentId: deleted!.agentId } : {}),
        })),
      };
    }
    const head = this.requireHead(input.key);
    if (input.action === "history") return { history: this.ledger.versions(head.key) };
    if (input.action === "version") return { version: this.requireVersion(head, input.version) };
    assertWritable();
    if (this.ledger.intents().some((intent) => intent.key === head.key))
      throw new RuntimeServiceError("上次操作仍待核对，请先重新读取。", 409);
    if (input.action === "clear") {
      this.write(() => this.ledger.clear(head.key, input.versions));
      return {};
    }
    if (head.last.version !== input.expectedVersion)
      throw new RuntimeServiceError("文档已变化，请重新读取版本后再操作。", 409);
    if (input.action === "purge") {
      if (!head.deleted) throw new RuntimeServiceError("请先将文档移入回收站。", 409);
      this.write(() => this.ledger.purge(head.key));
      return {};
    }
    if (input.action === "delete" && !head.deleted) {
      const backupId = this.backupId(head.last.id);
      const intent = {
        key: head.key,
        originalVersion: head.last.version,
        originalHash: head.last.hash,
        backupId,
        sourceIdentity: this.files.identity(head.last.id),
        writer,
      };
      this.begin(intent);
      this.perform(intent, () =>
        this.files.hold(head.last.id, head.last.hash, backupId, () =>
          this.write(() => {
            this.recycle(head, writer);
            this.ledger.committed(intent);
          }),
        ),
      );
      return {};
    }
    if (input.action === "move" && !head.deleted) {
      if (input.destination === head.last.id)
        return { document: this.observe(this.files.read(head.last.id), { actor: "external" }) };
      return { document: this.apply(head, head.last, input.destination, head.last.pins, writer) };
    }
    if (input.action === "restore") {
      const version =
        head.deleted && head.last.version === input.version ? head.last : this.requireVersion(head, input.version);
      const current = head.last.pins;
      const pins =
        input.pins && !sameKnowledgePins(current, version.pins)
          ? { ...version.pins, revision: current.revision + 1 }
          : current;
      return { document: this.apply(head, version, input.destination ?? head.last.id, pins, writer) };
    }
    throw new RuntimeServiceError("文档已在回收站。", 409);
  }

  private apply(
    head: Head,
    version: KnowledgeVersion,
    destination: string,
    pins: KnowledgePins,
    writer: KnowledgeActor,
  ): KnowledgeDocument {
    const samePath = !head.deleted && head.last.id === destination;
    if (!samePath) {
      // A known path that disappeared may have an older identity in the recycle bin.
      this.observePath(destination);
      this.files.assertVacant(destination);
    }
    const backupId = !head.deleted && !samePath ? this.backupId(head.last.id) : undefined;
    const folder = knowledgeFolder(destination);
    const proofId = `${folder ? folder + "/" : ""}.save-proof-${randomUUID()}`;
    const intent = {
      key: head.key,
      originalVersion: head.last.version,
      originalHash: head.last.hash,
      backupId,
      proofId,
      sourceIdentity: backupId ? this.files.identity(head.last.id) : undefined,
      result: { id: destination, hash: version.hash, pins },
      writer,
    };
    this.begin(intent);
    const operation = () => {
      const document = this.files.save(destination, samePath ? head.last.hash : null, version.text, proofId);
      return this.commitResult(head, document, pins, intent);
    };
    return this.perform(intent, () =>
      backupId ? this.files.hold(head.last.id, head.last.hash, backupId, operation) : operation(),
    );
  }

  private perform<T>(intent: Intent, operation: () => T): T {
    try {
      const result = operation();
      this.cleanup(intent);
      return result;
    } catch (error) {
      if (error instanceof MarkdownConflict) {
        this.cleanup({ ...intent, backupId: undefined });
        throw new RuntimeServiceError(error.message, 409);
      }
      throw error;
    }
  }

  private commitResult(head: Head, document: KnowledgeDocument, pins: KnowledgePins, intent: Intent) {
    const updated = this.write(() => {
      if (!head.deleted && head.last.id !== document.id) this.store.deleteKnowledgePins(head.last.id);
      this.installPins(document.id, pins);
      const result = this.snapshot(head.key, document, pins, intent.writer ?? { actor: "user" });
      this.ledger.committed(intent);
      return result;
    });
    return { ...document, pins, historyKey: head.key, version: updated.last.version };
  }
}
