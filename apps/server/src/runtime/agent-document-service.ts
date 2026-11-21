import type { AgentDocumentField, AgentFileWrite } from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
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
      this.store.finishFileWrite({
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

  save(agentId: string, field: AgentDocumentField, expectedHash: string, text: string) {
    this.operations.assertWritable();
    this.read(agentId);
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
    this.operations.write(() => this.store.createFileWrite(intent));
    try {
      const saved = this.files.save(agentId, field, expectedHash, text);
      this.operations.write(() => this.store.finishFileWrite({ ...intent, state: "applied" }));
      return saved;
    } catch (error) {
      if (error instanceof AgentFileConflict) {
        this.operations.write(() => this.store.finishFileWrite({ ...intent, state: "conflict" }));
        throw new RuntimeServiceError(error.message, 409);
      }
      this.operations.fault(error);
      throw error;
    }
  }
}
