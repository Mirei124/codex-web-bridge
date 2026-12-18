import { expect, it } from "vitest";
import { isNativeTraceObservation, type NativeTraceObservation } from "@cwb/runtime-core";
import { CodexTraceCollector } from "../src/traces.js";
const identity = { executionId: "e", attempt: 1, nativeThreadId: "thread", nativeTurnId: "turn" };
function fixture() {
  const values: NativeTraceObservation[] = [];
  const collector = new CodexTraceCollector(identity, (value) => values.push(value));
  const send = (method: string, fields: Record<string, unknown>) =>
    collector.observe(method, { threadId: "thread", turnId: "turn", ...fields });
  return { collector, values, send };
}
it("assembles indexed public reasoning, preserves item identity and ignores foreign and terminal deltas", () => {
  const f = fixture();
  f.send("item/started", { item: { id: "reason", type: "reasoning", summary: [] } });
  f.send("item/reasoning/summaryTextDelta", { itemId: "reason", summaryIndex: 1, delta: "second" });
  f.send("item/reasoning/summaryTextDelta", { itemId: "reason", summaryIndex: 0, delta: "first" });
  f.send("item/reasoning/summaryTextDelta", { itemId: "reason", summaryIndex: 0, delta: " part" });
  expect(f.values.at(-1)?.text).toBe("first part\nsecond");
  f.send("item/reasoning/textDelta", { threadId: "foreign", itemId: "reason", contentIndex: 0, delta: "foreign" });
  f.send("item/completed", {
    item: { id: "reason", type: "reasoning", summary: ["first part", "second"], content: ["public reasoning"] },
  });
  const final = f.values.at(-1)!;
  expect(final).toMatchObject({
    ...identity,
    itemId: "reason",
    state: "completed",
    text: "public reasoning\nfirst part\nsecond",
    timing: { source: "observed" },
  });
  expect(final.timing?.durationMs).toBeGreaterThanOrEqual(0);
  const count = f.values.length;
  f.send("item/reasoning/textDelta", { itemId: "reason", contentIndex: 0, delta: "late" });
  f.collector.close();
  expect(f.values).toHaveLength(count);
  expect(f.values.every(isNativeTraceObservation)).toBe(true);
});
it("projects actual tool fields, numeric exit code and public MCP content without private data", () => {
  const f = fixture();
  f.send("item/started", {
    item: { id: "command", type: "commandExecution", command: "echo hello", status: "inProgress" },
  });
  f.send("item/completed", {
    item: {
      id: "command",
      type: "commandExecution",
      command: "echo hello",
      aggregatedOutput: "hello",
      status: "completed",
      durationMs: 123,
      exitCode: 7,
      processId: "private-process",
    },
  });
  expect(f.values.at(-1)).toMatchObject({
    toolKind: "command",
    input: "echo hello",
    output: "hello",
    exitCode: 7,
    timing: { source: "engine", durationMs: 123 },
  });
  expect(f.values.at(-1)?.timing?.observedWindow?.startedAt).toBeDefined();
  expect(f.values.at(-1)?.timing?.observedWindow?.finishedAt).toBeDefined();
  f.send("item/completed", {
    item: {
      id: "mcp",
      type: "mcpToolCall",
      tool: "safe-name",
      status: "completed",
      arguments: { secret: "must-not-copy" },
      result: {
        content: [
          { type: "text", text: "public result" },
          { type: "image", data: "must-not-copy" },
        ],
        structuredContent: { nested: { id_token: "must-not-copy" }, value: "visible" },
        _meta: "must-not-copy",
      },
    },
  });
  expect(f.values.at(-1)).toMatchObject({ toolKind: "mcp", name: "safe-name" });
  expect(f.values.at(-1)?.timing).toBeUndefined();
  expect(f.values.at(-1)?.input).toContain("[private value omitted]");
  expect(f.values.at(-1)?.output).toContain("public result");
  expect(f.values.at(-1)?.output).toContain("visible");
  f.send("item/completed", {
    item: { id: "image", type: "imageView", path: "private-image-path", bytes: "must-not-copy" },
  });
  expect(JSON.stringify(f.values)).not.toMatch(/must-not-copy|private-process|private-image-path/);
  expect(f.values.every(isNativeTraceObservation)).toBe(true);
});
it("bounds raw accumulators as whole fields and records incomplete items unknown only once", () => {
  const f = fixture();
  f.send("item/reasoning/textDelta", { itemId: "r", contentIndex: 0, delta: "x".repeat(256 * 1024 + 1) });
  expect(f.values.at(-1)?.text).toBe("[oversized native detail omitted]");
  f.collector.close();
  expect(f.values.at(-1)).toMatchObject({ state: "unknown", revision: 2 });
  expect(f.values.at(-1)?.timing).toBeUndefined();
  const count = f.values.length;
  f.collector.close();
  expect(f.values).toHaveLength(count);
});
