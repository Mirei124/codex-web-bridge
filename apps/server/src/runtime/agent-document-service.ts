import { parseAgentMemorySettings, type AgentDocumentField, type AgentFileWrite } from "@cwb/runtime-core";
import type { AgentMemoryUndoChange, RuntimeStorage } from "@cwb/storage/runtime";
import { randomUUID } from "node:crypto";
import { AgentFiles, AgentFileConflict, contentHash, agentDocumentLimit } from "./agent-files.js";
import { RuntimeServiceError } from "./service-errors.js";
/** Owns document recovery and CAS write bookkeeping; runtime retains persistence fault authority. */
export class AgentDocumentService {
  private readonly documentErrors = new Map<string, string>();
  constructor(
    private readonly store: RuntimeStorage,
    private readonly files: AgentFiles,
    private readonly operations: {
      assertWritable: () => void;
      write: <T>(operation: () => T) => T;
      fault: (error: unknown) => void;
    },
  ) {}
  recover() {
    for (const agent of this.store.agents()) {
      try {
        this.files.ensure(agent.id);
      } catch (error) {
        this.documentErrors.set(agent.id, error instanceof Error ? error.message : "Agent文件不可读取");
      }
    }
    for (const pending of this.store.fileWrites().filter((item) => item.state === "pending")) {
      let hash: string;
      try {
        hash = this.files.read(pending.agentId, pending.field).hash;
      } catch (error) {
        this.documentErrors.set(pending.agentId, error instanceof Error ? error.message : "Agent文件需要检查");
        continue;
      }
      this.store.finishDocumentWrite({
        ...pending,
        state: hash === pending.afterHash ? "applied" : hash === pending.beforeHash ? "not_applied" : "conflict",
      });
    }
  }
  read(agentId: string) {
    if (!this.store.agents().some((item) => item.id === agentId))
      throw new RuntimeServiceError("Agent does not exist", 404);
    try {
      const result = {
        agentId,
        prompt: this.files.read(agentId, "prompt"),
        memory: this.files.read(agentId, "memory"),
        "memory-settings": this.memorySettings(agentId),
        paths: this.files.paths(agentId),
        writes: this.store.fileWrites(agentId).filter((item) => item.state !== "applied"),
      };
      this.documentErrors.delete(agentId);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Agent文件不可读取";
      this.documentErrors.set(agentId, message);
      throw new RuntimeServiceError(message, 422);
    }
  }

  memorySettings(agentId: string) {
    const text = this.store.agentMemorySettings(agentId);
    return { field: "memory-settings" as const, text, hash: contentHash(text) };
  }

  save(
    agentId: string,
    field: AgentDocumentField,
    expectedHash: string,
    text: string,
    memoryUndo?: AgentMemoryUndoChange,
  ) {
    this.operations.assertWritable();
    this.read(agentId);
    if (field === "memory-settings") {
      try {
        if (text.length > 100) throw Error();
        parseAgentMemorySettings(text);
      } catch {
        throw new RuntimeServiceError("Agent 记忆设置无效。", 400);
      }
      const current = this.memorySettings(agentId);
      if (current.hash !== expectedHash) throw new RuntimeServiceError("记忆设置已变化，请重新读取并比较后保存。", 409);
      if (current.text !== text) this.operations.write(() => this.store.saveAgentMemorySettings(agentId, text));
      return this.memorySettings(agentId);
    }
    if (Buffer.byteLength(text, "utf8") > agentDocumentLimit)
      throw new RuntimeServiceError("Document exceeds size limit", 400);
    if (this.files.read(agentId, field).hash !== expectedHash)
      throw new RuntimeServiceError("文件已变化，请重新读取并比较后保存。", 409);
    const intent: AgentFileWrite = {
      id: randomUUID(),
      agentId,
      field,
      beforeHash: expectedHash,
      afterHash: contentHash(text),
      state: "pending",
    };
    this.operations.write(() =>
      memoryUndo ? this.store.createMemoryWrite(intent, memoryUndo) : this.store.createFileWrite(intent),
    );
    try {
      const saved = this.files.save(agentId, field, expectedHash, text);
      this.operations.write(() => this.store.finishDocumentWrite({ ...intent, state: "applied" }));
      return saved;
    } catch (error) {
      if (error instanceof AgentFileConflict) {
        this.operations.write(() => this.store.finishDocumentWrite({ ...intent, state: "conflict" }));
        throw new RuntimeServiceError(error.message, 409);
      }
      this.operations.fault(error);
      throw error;
    }
  }
}
