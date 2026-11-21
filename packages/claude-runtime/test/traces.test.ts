import { expect, it } from "vitest";
import { isNativeTraceObservation, type NativeTraceObservation } from "@cwb/runtime-core";
import { ClaudeTraceCollector } from "../src/traces.js";
const identity = { executionId: "e", attempt: 1, nativeThreadId: "session", nativeTurnId: "turn" };
function fixture() {
  const values: NativeTraceObservation[] = [];
  const collector = new ClaudeTraceCollector(identity, (value) => values.push(value));
  const send = (type: string, content: unknown[], extras = {}) =>
    collector.observe({
      type,
      session_id: "session",
      uuid: "native-message",
      parent_tool_use_id: null,
      message: { content },
      ...extras,
    });
  return { collector, values, send };
}
it("records public thinking only, deduplicates assistant blocks and rejects foreign/subagent messages", () => {
  const f = fixture();
  const content = [
    { type: "thinking", thinking: "public thought", signature: "private-signature" },
    { type: "redacted_thinking", data: "private-opaque" },
  ];
  f.send("assistant", content);
  f.send("assistant", content);
  f.send("assistant", content, { session_id: "other" });
  f.send("assistant", content, { parent_tool_use_id: "child" });
  expect(f.values).toHaveLength(1);
  expect(f.values[0]).toMatchObject({ ...identity, text: "public thought", state: "completed" });
  expect(f.values[0]?.timing).toBeUndefined();
  expect(JSON.stringify(f.values)).not.toContain("private-");
});
it("captures named tool summaries and observed interval without arbitrary MCP or image results", () => {
  const f = fixture();
  f.send("assistant", [
    { type: "tool_use", id: "bash", name: "Bash", input: { command: "echo hello", private: "not-copied" } },
    { type: "tool_use", id: "mcp", name: "mcp__server__tool", input: { secret: "not-copied" } },
  ]);
  f.send("user", [
    {
      type: "tool_result",
      tool_use_id: "bash",
      is_error: false,
      content: [
        { type: "text", text: "hello" },
        { type: "image", data: "not-copied" },
      ],
    },
    { type: "tool_result", tool_use_id: "mcp", is_error: true, content: "not-copied" },
  ]);
  expect(f.values[2]).toMatchObject({
    itemId: "bash",
    state: "completed",
    output: "hello",
    timing: { source: "observed" },
  });
  expect(f.values[2]?.timing?.durationMs).toBeGreaterThanOrEqual(0);
  expect(f.values[3]).toMatchObject({ itemId: "mcp", state: "failed", toolKind: "mcp" });
  expect(JSON.stringify(f.values)).not.toContain("not-copied");
  expect(f.values.every(isNativeTraceObservation)).toBe(true);
  f.collector.close();
  expect(f.values).toHaveLength(4);
});
it("closes incomplete tool observations as unknown and preserves no invented native duration", () => {
  const f = fixture();
  f.send("assistant", [{ type: "tool_use", id: "tool", name: "Read", input: { file_path: "not-copied" } }]);
  f.collector.close();
  f.collector.close();
  expect(f.values).toHaveLength(2);
  expect(f.values[1]).toMatchObject({ state: "unknown", revision: 2, timing: { source: "observed" } });
});

it.each([undefined, false, true, null, "false"])(
  "projects native tool results with optional is_error=%s without inventing missing results",
  (is_error) => {
    const f = fixture();
    f.send("assistant", [{ type: "tool_use", id: "read", name: "Read", input: { file_path: "private" } }]);
    f.send("user", [
      {
        type: "tool_result",
        tool_use_id: "read",
        ...(is_error === undefined ? {} : { is_error }),
        content: "not copied",
      },
    ]);
    expect(f.values.at(-1)?.state).toBe(
      is_error === true ? "failed" : is_error === false || is_error === undefined ? "completed" : "unknown",
    );
    expect(JSON.stringify(f.values)).not.toContain("not copied");
  },
);
