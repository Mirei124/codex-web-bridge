import { traceIdentityText, tracePublicToolText, traceExitCode, type NativeTraceObservation } from "@cwb/runtime-core";

/** The native Messages schema makes is_error optional; only malformed values remain unknown. */
export function claudeToolResultOutcome(isError: unknown): "completed" | "failed" | "unknown" {
  return isError === true ? "failed" : isError === false || isError === undefined ? "completed" : "unknown";
}

type RecordValue = Record<string, unknown>;
const object = (value: unknown): value is RecordValue => !!value && typeof value === "object" && !Array.isArray(value);
const bound = (value: unknown) =>
  typeof value === "string" ? (value.length <= 256 * 1024 ? value : "[oversized native detail omitted]") : undefined;
/** Only public thinking and named, known tool fields; signatures and arbitrary tool JSON are not copied. */
export class ClaudeTraceCollector {
  private readonly tools = new Map<
    string,
    {
      name: string;
      kind: NonNullable<NativeTraceObservation["toolKind"]>;
      revision: number;
      done: boolean;
      wall: string;
      mono: number;
    }
  >();
  private readonly thinking = new Set<string>();
  private sequence = 0;
  constructor(
    private readonly identity: Pick<
      NativeTraceObservation,
      "executionId" | "attempt" | "nativeThreadId" | "nativeTurnId"
    >,
    private readonly emit: (value: NativeTraceObservation) => void,
  ) {}
  close() {
    for (const [itemId, tool] of this.tools)
      if (!tool.done) {
        tool.done = true;
        this.emit({
          ...this.identity,
          itemId,
          eventId: `trace:${++this.sequence}`,
          revision: ++tool.revision,
          kind: "tool",
          toolKind: tool.kind,
          name: tool.name,
          state: "unknown",
          timing: {
            source: "observed",
            startedAt: tool.wall,
            finishedAt: new Date().toISOString(),
            durationMs: Math.max(0, performance.now() - tool.mono),
          },
        });
      }
  }
  observe(value: unknown) {
    if (
      !object(value) ||
      value.session_id !== this.identity.nativeThreadId ||
      value.parent_tool_use_id != null ||
      !object(value.message) ||
      !Array.isArray(value.message.content)
    )
      return;
    const blocks = value.message.content;
    if (blocks.length > 256) return;
    if (value.type === "assistant")
      blocks.forEach((block, index) => {
        if (!object(block)) return;
        if (block.type === "thinking" && traceIdentityText(value.uuid)) {
          const itemId = `thinking:${value.uuid}:${index}`;
          if (!traceIdentityText(itemId) || this.thinking.has(itemId) || this.thinking.size >= 256) return;
          const text = bound(block.thinking);
          if (text === undefined) return;
          this.thinking.add(itemId);
          this.emit({
            ...this.identity,
            itemId,
            eventId: `trace:${++this.sequence}`,
            revision: 1,
            kind: "reasoning",
            state: "completed",
            text,
          });
        }
        if (
          block.type !== "tool_use" ||
          !traceIdentityText(block.id) ||
          typeof block.name !== "string" ||
          this.tools.has(block.id) ||
          this.tools.size >= 256
        )
          return;
        const name = bound(block.name)!;
        const kind: NonNullable<NativeTraceObservation["toolKind"]> =
          name === "Bash"
            ? "command"
            : ["Write", "Edit", "MultiEdit"].includes(name)
              ? "file-change"
              : name === "WebSearch"
                ? "web-search"
                : name.startsWith("mcp__")
                  ? "mcp"
                  : "tool";
        const tool = { name, kind, revision: 1, done: false, wall: new Date().toISOString(), mono: performance.now() };
        this.tools.set(block.id, tool);
        const input = object(block.input) ? tracePublicToolText(block.input) : undefined;
        this.emit({
          ...this.identity,
          itemId: block.id,
          eventId: `trace:${++this.sequence}`,
          revision: 1,
          kind: "tool",
          toolKind: kind,
          name,
          state: "running",
          ...(input === undefined ? {} : { input }),
          timing: { source: "observed", startedAt: tool.wall },
        });
      });
    if (value.type === "user")
      for (const block of blocks) {
        if (!object(block) || block.type !== "tool_result" || !traceIdentityText(block.tool_use_id)) continue;
        const tool = this.tools.get(block.tool_use_id);
        if (!tool || tool.done) continue;
        tool.done = true;
        let output: string | undefined;
        if (Array.isArray(block.content)) {
          const parts =
            block.content.length > 128
              ? ["[oversized native detail omitted]"]
              : block.content.flatMap((part) =>
                  object(part) && part.type === "text" && typeof part.text === "string" ? [part.text] : [],
                );
          output = tracePublicToolText(parts.map((part) => tracePublicToolText(part) ?? "").join("\n"));
        } else if (typeof block.content === "string") output = tracePublicToolText(block.content);
        const details =
          blocks.length <= 256 &&
          blocks.filter((part) => object(part) && part.type === "tool_result").length === 1 &&
          object(value.tool_use_result) &&
          (value.tool_use_result.tool_use_id === undefined || value.tool_use_result.tool_use_id === block.tool_use_id)
            ? value.tool_use_result
            : undefined;
        const exitCode =
          tool.kind === "command" && details && traceExitCode(details.exitCode) ? details.exitCode : undefined;
        if (tool.kind === "file-change" && details) {
          const changes = Object.fromEntries(
            ["filePath", "structuredPatch", "oldString", "newString", "content", "replaceAll", "userModified"].flatMap(
              (key) => (details[key] === undefined ? [] : [[key, details[key]]]),
            ),
          );
          if (Object.keys(changes).length)
            output = tracePublicToolText({ ...(output === undefined ? {} : { result: output }), changes });
        } else if (tool.kind === "mcp" && details?.structuredContent !== undefined) {
          output = tracePublicToolText({
            ...(output === undefined ? {} : { result: output }),
            structuredContent: details.structuredContent,
          });
        }
        this.emit({
          ...this.identity,
          itemId: block.tool_use_id,
          eventId: `trace:${++this.sequence}`,
          revision: ++tool.revision,
          kind: "tool",
          toolKind: tool.kind,
          name: tool.name,
          state: claudeToolResultOutcome(block.is_error),
          ...(output === undefined ? {} : { output }),
          ...(exitCode === undefined ? {} : { exitCode }),
          timing: {
            source: "observed",
            startedAt: tool.wall,
            finishedAt: new Date().toISOString(),
            durationMs: Math.max(0, performance.now() - tool.mono),
          },
        });
      }
  }
}
