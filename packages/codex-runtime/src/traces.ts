import {
  traceIdentityText,
  tracePublicToolText,
  traceExitCode,
  type NativeTraceObservation,
  type TraceTiming,
} from "@cwb/runtime-core";

type Item = Record<string, unknown>;
type Trace = {
  kind: NativeTraceObservation["kind"];
  state: NativeTraceObservation["state"];
  toolKind?: NativeTraceObservation["toolKind"];
  name?: string;
  text?: string;
  input?: string;
  output?: string;
  exitCode?: number;
};
const object = (value: unknown): value is Item => !!value && typeof value === "object" && !Array.isArray(value);
const kinds = {
  commandExecution: "command",
  fileChange: "file-change",
  mcpToolCall: "mcp",
  dynamicToolCall: "dynamic",
  webSearch: "web-search",
  imageView: "image-view",
} as const;
const ceiling = 256 * 1024;
const oversized = "[oversized native detail omitted]";
function textParts(content: unknown) {
  if (!Array.isArray(content)) return typeof content === "string" ? [content] : [];
  if (content.length > 256) return [oversized];
  return content.flatMap((part) =>
    object(part) && ["text", "inputText", "outputText"].includes(String(part.type)) && typeof part.text === "string"
      ? [part.text]
      : object(part) && part.type === "resource" && object(part.resource) && typeof part.resource.text === "string"
        ? [part.resource.text]
        : [],
  );
}
/** A bounded view of public app-server items, not a copy of native RPC payloads. */
export class CodexTraceCollector {
  private readonly items = new Map<
    string,
    {
      revision: number;
      terminal: boolean;
      start?: { wall: string; mono: number };
      parts: Map<string, string>;
      trace: Trace;
    }
  >();
  private textBytes = 0;
  private sequence = 0;
  constructor(
    private readonly identity: Pick<
      NativeTraceObservation,
      "executionId" | "attempt" | "nativeThreadId" | "nativeTurnId"
    >,
    private readonly emit: (value: NativeTraceObservation) => void,
  ) {}
  private text(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    if (value.length > ceiling || this.textBytes + value.length > 2 * 1024 * 1024) return oversized;
    this.textBytes += value.length;
    return value;
  }
  close() {
    for (const [itemId, item] of this.items)
      if (!item.terminal) {
        item.terminal = true;
        this.emit({
          ...this.identity,
          itemId,
          eventId: `trace:${++this.sequence}`,
          revision: ++item.revision,
          ...item.trace,
          state: "unknown",
          ...(item.start
            ? {
                timing: {
                  source: "observed" as const,
                  startedAt: item.start.wall,
                  finishedAt: new Date().toISOString(),
                  durationMs: Math.max(0, performance.now() - item.start.mono),
                },
              }
            : {}),
        });
      }
  }
  observe(method: string, params: Item) {
    if (params.threadId !== this.identity.nativeThreadId || params.turnId !== this.identity.nativeTurnId) return;
    const native = object(params.item) ? params.item : undefined;
    const id = native?.id ?? params.itemId;
    if (!traceIdentityText(id)) return;
    const started = method === "item/started",
      completed = method === "item/completed";
    const delta = method === "item/reasoning/summaryTextDelta" || method === "item/reasoning/textDelta";
    if (!started && !completed && !delta) return;
    let item = this.items.get(id);
    if (item?.terminal) return;
    let trace: Trace;
    if (delta || native?.type === "reasoning")
      trace = { kind: "reasoning", state: completed ? "completed" : "running" };
    else {
      const type = native?.type;
      if (typeof type !== "string" || !Object.hasOwn(kinds, type)) return;
      trace = {
        kind: "tool",
        toolKind: kinds[type as keyof typeof kinds],
        state: !completed
          ? "running"
          : native?.status === "failed"
            ? "failed"
            : native?.status === "completed" || type === "webSearch" || type === "imageView"
              ? "completed"
              : "unknown",
      };
    }
    if (!item) {
      if (this.items.size >= 256) return;
      item = { revision: 0, terminal: false, parts: new Map(), trace };
      this.items.set(id, item);
    }
    if (item.trace.kind !== trace.kind || item.trace.toolKind !== trace.toolKind) return;
    if (started && !item.start) item.start = { wall: new Date().toISOString(), mono: performance.now() };
    if (trace.kind === "reasoning") {
      if (delta) {
        const index = method.endsWith("summaryTextDelta") ? params.summaryIndex : params.contentIndex;
        if (
          !Number.isSafeInteger(index) ||
          (index as number) < 0 ||
          (index as number) > 128 ||
          typeof params.delta !== "string"
        )
          return;
        const key = `${method.endsWith("summaryTextDelta") ? "s" : "c"}:${index}`;
        const prior = item.parts.get(key) ?? "";
        const addition = this.text(params.delta);
        item.parts.set(
          key,
          prior === oversized || addition === oversized || prior.length + params.delta.length > ceiling
            ? oversized
            : prior + addition,
        );
      } else if (native) {
        for (const [prefix, values] of [
          ["s", native.summary],
          ["c", native.content],
        ] as const) {
          if (Array.isArray(values) && values.length <= 129)
            values.forEach((value, index) => {
              const text = this.text(value);
              if (text !== undefined) item!.parts.set(`${prefix}:${index}`, text);
            });
        }
      }
      const values = [...item.parts.entries()]
        .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))
        .map(([, text]) => text);
      trace.text =
        values.some((text) => text === oversized) || values.reduce((sum, text) => sum + text.length, 0) > ceiling
          ? oversized
          : values.join("\n");
    } else if (native) {
      if (native.type === "commandExecution") {
        trace.name = "Command";
        trace.input = this.text(
          typeof native.cwd === "string"
            ? tracePublicToolText({ command: native.command, cwd: native.cwd })
            : native.command,
        );
        if (completed && traceExitCode(native.exitCode)) trace.exitCode = native.exitCode;
        trace.output = this.text(native.aggregatedOutput);
      } else if (native.type === "fileChange") {
        trace.name = "File changes";
        if (Array.isArray(native.changes) && native.changes.length <= 64) {
          const fields: string[] = [];
          for (const change of native.changes)
            if (object(change)) {
              const path = this.text(change.path),
                diff = this.text(change.diff);
              if (path !== undefined) fields.push(path);
              if (object(change.kind) && ["add", "delete", "update"].includes(String(change.kind.type))) {
                fields.push(String(change.kind.type));
                if (typeof change.kind.move_path === "string") fields.push(this.text(change.kind.move_path) ?? "");
              }
              if (diff !== undefined) fields.push(diff);
            }
          trace.output =
            fields.some((text) => text === oversized) || fields.reduce((sum, text) => sum + text.length, 0) > ceiling
              ? oversized
              : fields.join("\n");
        }
      } else if (native.type === "webSearch") {
        trace.name = "Web search";
        trace.input = this.text(native.query);
      } else {
        trace.name = this.text(native.tool) ?? (native.type === "imageView" ? "Image view" : "Tool");
        if (native.type === "mcpToolCall" || native.type === "dynamicToolCall") {
          trace.input = this.text(tracePublicToolText(native.arguments));
          if (native.type === "mcpToolCall") {
            const result = object(native.result) ? native.result : undefined;
            const error = object(native.error) ? native.error : undefined;
            if (result || error)
              trace.output = this.text(
                tracePublicToolText({
                  ...(result
                    ? {
                        content: textParts(result.content),
                        ...(result.structuredContent == null ? {} : { structuredContent: result.structuredContent }),
                      }
                    : {}),
                  ...(typeof error?.message === "string" ? { error: error.message } : {}),
                }),
              );
          } else if (Array.isArray(native.contentItems)) {
            trace.output = this.text(tracePublicToolText(textParts(native.contentItems)));
          }
        }
      }
    }
    const timing: TraceTiming | undefined =
      typeof native?.durationMs === "number" &&
      Number.isFinite(native.durationMs) &&
      native.durationMs >= 0 &&
      native.durationMs <= 7 * 86400000
        ? {
            source: "engine",
            durationMs: native.durationMs,
            ...(item.start
              ? {
                  observedWindow: {
                    startedAt: item.start.wall,
                    ...(completed ? { finishedAt: new Date().toISOString() } : {}),
                  },
                }
              : {}),
          }
        : item.start
          ? {
              source: "observed",
              startedAt: item.start.wall,
              ...(completed
                ? { finishedAt: new Date().toISOString(), durationMs: Math.max(0, performance.now() - item.start.mono) }
                : {}),
            }
          : undefined;
    item.trace = trace;
    item.terminal = completed;
    const revision = ++item.revision;
    this.emit({
      ...this.identity,
      itemId: id,
      eventId: `trace:${++this.sequence}`,
      revision,
      ...trace,
      ...(timing ? { timing } : {}),
    });
  }
}
