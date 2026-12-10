import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Conversation, Execution, StoredExecution } from "@cwb/runtime-core";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { expect, it } from "vitest";
import { AgentFiles } from "./agent-files.js";
import { AgentDocumentService } from "./agent-document-service.js";
import { AgentMemory } from "./agent-memory.js";

it("freezes only eligible same-scope excerpts and preserves concurrent Markdown outside tool-owned notes", () => {
  const directory = mkdtempSync(join(tmpdir(), "cwb-memory-"));
  const db = join(directory, "runtime.db");
  let store = new RuntimeStorage(db);
  try {
    const files = new AgentFiles(join(directory, "agents"));
    const createMemory = () => {
      const documents = new AgentDocumentService(store, files, {
        assertWritable: () => {},
        write: (operation) => operation(),
        fault: (error) => {
          throw error;
        },
      });
      return new AgentMemory(store, files, documents);
    };
    let memory = createMemory();
    for (const id of ["a", "b"]) {
      store.createAgent({ id, engine: "codex" });
      files.ensure(id);
    }
    const current: Conversation = { id: "current", agentId: "a", cwd: directory };
    store.createConversation(current);
    const turn = (
      conversation: Conversation,
      id: string,
      overrides: Partial<StoredExecution> = {},
    ): StoredExecution => {
      const value: StoredExecution = {
        id,
        agentId: conversation.agentId,
        conversationId: conversation.id,
        input: `input-${id}`,
        output: `reply-${id}`,
        status: "completed",
        attempts: 1,
        humanMessage: true,
        ...overrides,
      };
      store.createExecution(value);
      return value;
    };
    const sibling = (id: string, overrides: Partial<Conversation> = {}, execution?: Partial<StoredExecution>) => {
      const conversation = { ...current, id, ...overrides };
      store.createConversation(conversation);
      turn(conversation, id, execution);
      return conversation;
    };
    turn(current, "same");
    sibling("other-agent", { agentId: "b" });
    sibling("different-dir", { cwd: join(directory, "other") });
    sibling("different-project", { projectId: "p" });
    const shifted = sibling("shifted", { projectId: "p" });
    memory.withBackground(store.execution("shifted") as Execution);
    store.updateConversation({ ...shifted, projectId: undefined, projectRevision: 1 });
    sibling("group", { purpose: { kind: "group-member", groupId: "g", memberId: "m" } });
    sibling("auto", {}, { humanMessage: undefined });
    sibling("schedule", {}, { cronSource: { planId: "p", runId: "cron-run" } });
    sibling("moved", { projectRevision: 2 });
    sibling("eligible", { title: "真实来源" });
    const e = turn(current, "active", { status: "running", output: undefined });
    const path = files.paths("a").memory;
    writeFileSync(path, "外部备注");
    expect(memory.withBackground(e as Execution).input).toBe(e.input);
    expect(() => memory.remember(current, e, { key: "style", conclusion: "简练" })).toThrow();

    store.saveAgentMemorySettings("a", '{"memory":true,"recent":true}');
    expect(memory.withBackground(e as Execution).input).toBe(e.input);
    expect(memory.remember(current, e, { key: "style", conclusion: "简练" })).toMatchObject({
      changed: true,
      conversationId: "current",
      executionId: "active",
    });
    expect(memory.remember(current, e, { key: "style", conclusion: "简练" })).toMatchObject({ changed: false });
    writeFileSync(path, files.read("a", "memory").text + "外部追加");
    expect(memory.remember(current, e, { key: "style", conclusion: "具体" })).toMatchObject({ changed: true });
    expect(files.read("a", "memory").text).toContain("外部追加");
    expect(files.read("a", "memory").text.match(/<!-- cwb-memory:style -->/g)).toHaveLength(1);
    const next = turn(current, "next", { status: "running", output: undefined });
    const background = memory.withBackground(next as Execution).input;
    expect(background).toContain("外部备注");
    expect(background).toContain("具体");
    expect(background).toContain("reply-eligible");
    expect(background).toContain("真实来源");
    for (const id of [
      "same",
      "other-agent",
      "different-dir",
      "different-project",
      "shifted",
      "group",
      "auto",
      "schedule",
      "moved",
    ])
      expect(background).not.toContain(`reply-${id}`);
    expect(store.execution(next.id)?.input).toBe(next.input);
    store.close();
    store = new RuntimeStorage(db);
    memory = createMemory();
    store.saveAgentMemorySettings("a", '{"memory":false,"recent":false}');
    writeFileSync(path, "另一个编辑");
    expect(memory.withBackground({ ...next, attempts: 2 } as Execution).input).toBe(background);
    store.saveAgentMemorySettings("a", '{"memory":false,"recent":true}');
    const recentOnly = turn(current, "recent-only", { status: "running", output: undefined });
    const excerpts = memory.withBackground(recentOnly as Execution).input;
    expect(excerpts).toContain("reply-eligible");
    expect(excerpts).not.toContain("另一个编辑");
  } finally {
    store.close();
    rmSync(directory, { force: true, recursive: true });
  }
});
