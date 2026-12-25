import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Conversation, Execution, StoredExecution } from "@cwb/runtime-core";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { expect, it } from "vitest";
import { AgentFiles, contentHash } from "./agent-files.js";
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
    expect(memory.canRememberProactively(current, e)).toBe(false);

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
    expect(memory.undoRecords("a")).toMatchObject([{ key: "style", previous: expect.stringContaining("简练") }]);
    expect(memory.undoRecords("b")).toEqual([]);
    expect(() => memory.remember(current, e, { key: "other", conclusion: "长期设定", source: "proactive" })).toThrow(
      "主动整理",
    );
    store.saveAgentMemorySettings("a", '{"memory":true,"recent":true,"proactive":true}');
    expect(memory.canRememberProactively(current, e)).toBe(true);
    for (const id of ["group", "auto", "schedule"])
      expect(memory.canRememberProactively(store.conversation(id)!, store.execution(id)!)).toBe(false);
    const initial = files.read("a", "memory").text;
    expect(memory.remember(current, e, { key: "other", conclusion: "长期设定", source: "proactive" })).toMatchObject({
      changed: true,
    });
    const created = memory.undoRecords("a").find(({ key }) => key === "other")!;
    expect(created.previous).toBeNull();
    expect(memory.undo("a", { key: created.key, id: created.id })).toEqual({
      key: created.key,
      id: created.id,
      state: "applied",
    });
    expect(files.read("a", "memory").text).toBe(initial);
    expect(() => memory.undo("a", created)).toThrow("已使用");
    memory.remember(current, e, { key: "append", conclusion: "新增后外部追加", source: "proactive" });
    const appended = memory.undoRecords("a").find(({ key }) => key === "append")!;
    writeFileSync(path, files.read("a", "memory").text + "后续新增行");
    memory.undo("a", appended);
    expect(files.read("a", "memory").text).toBe(initial + "\n\n\n后续新增行");
    writeFileSync(path, initial);
    const next = turn(current, "next", { status: "running", output: undefined });
    const background = memory.withBackground(next as Execution).input;
    expect(background).toContain("外部备注");
    expect(background).toMatch(/^input-next\n\n【工作台记忆规则】.*\n\nAgent 参考背景/s);
    expect(background).toContain("其余长期结论 source=proactive");
    const blank = turn(current, "blank", { input: "   ", status: "running", output: undefined });
    expect(memory.withBackground(blank as Execution).input).not.toContain("【工作台记忆规则】");
    expect(memory.withBackground(store.execution("group") as Execution).input).not.toContain("【工作台记忆规则】");
    const emptyMemory = { id: "empty-memory", agentId: "b", cwd: directory };
    store.createConversation(emptyMemory);
    store.saveAgentMemorySettings("b", '{"memory":true,"recent":false,"proactive":true}');
    const cold = turn(emptyMemory, "cold", { status: "running", output: undefined });
    const coldInput = memory.withBackground(cold as Execution).input;
    expect(coldInput).toContain("【工作台记忆规则】");
    expect(coldInput).not.toContain("Agent 参考背景");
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
    const previous = memory.undoRecords("a").find(({ key }) => key === "style")!;
    expect(previous.previous).toContain("简练");
    expect(() => memory.undo("b", previous)).toThrow("已使用");
    const changed = files.read("a", "memory").text.replace("具体", "手工更改");
    writeFileSync(path, changed);
    expect(() => memory.undo("a", previous)).toThrow("手动核对");
    expect(() => memory.remember(current, e, { key: "style", conclusion: "新结论", source: "proactive" })).toThrow(
      "外部编辑",
    );
    writeFileSync(path, changed.replace("手工更改", "外".repeat(5000)));
    expect(() => memory.remember(current, e, { key: "style", conclusion: "新结论", source: "proactive" })).toThrow(
      "外部编辑",
    );
    writeFileSync(path, changed);
    expect(files.read("a", "memory").text).toBe(changed);
    writeFileSync(path, changed.replace("手工更改", "具体") + "后续手工备注");
    expect(memory.undo("a", previous)).toMatchObject({ state: "applied", key: "style" });
    expect(files.read("a", "memory").text).toContain("后续手工备注");
    expect(files.read("a", "memory").text).toContain("简练");
    expect(memory.undoRecords("a")).toEqual([]);
    const longPrevious = "外".repeat(5000);
    writeFileSync(path, files.read("a", "memory").text.replace("简练", longPrevious));
    expect(memory.remember(current, e, { key: "style", conclusion: "明确交办的结论" })).toMatchObject({
      changed: true,
    });
    expect(memory.undoRecords("a")[0]?.previous).toContain(longPrevious);
    expect(JSON.stringify(store.fileWrites("a"))).not.toContain("简练");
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

it.each(["applied", "not_applied", "conflict"] as const)(
  "recovers memory undo only from confirmed file writes (%s)",
  (state) => {
    const directory = mkdtempSync(join(tmpdir(), "cwb-memory-recovery-"));
    const database = join(directory, "runtime.db");
    let store = new RuntimeStorage(database);
    try {
      store.createAgent({ id: "a", engine: "codex" });
      const files = new AgentFiles(join(directory, "agents"));
      files.ensure("a");
      const intent = {
        id: "file-intent",
        agentId: "a",
        field: "memory",
        state: "pending",
        beforeHash: contentHash("before"),
        afterHash: contentHash("after"),
      } as const;
      const record = {
        id: "undo-id",
        key: "style",
        previous: "previous-segment",
        afterSegmentHash: contentHash("after"),
      };
      store.createMemoryWrite(intent, { kind: "record", value: record });
      writeFileSync(files.paths("a").memory, { applied: "after", not_applied: "before", conflict: "external" }[state]);
      store.close();
      store = new RuntimeStorage(database);
      const documents = new AgentDocumentService(store, files, {
        assertWritable: () => {},
        write: (operation) => operation(),
        fault: (error) => {
          throw error;
        },
      });
      documents.recover();
      expect(store.fileWrites("a")).toEqual([{ ...intent, state }]);
      expect(store.memoryUndoRecords("a")).toEqual(state === "applied" ? [record] : []);
      expect(JSON.stringify(documents.read("a").writes)).not.toContain(record.previous);
      documents.recover();
      expect(store.memoryUndoRecords("a")).toEqual(state === "applied" ? [record] : []);
    } finally {
      store.close();
      rmSync(directory, { force: true, recursive: true });
    }
  },
);
