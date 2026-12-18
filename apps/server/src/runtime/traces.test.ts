import { expect, it } from "vitest";
import { SecretOutput } from "./engine-configuration/launch.js";
import { normalizeTrace, safeTraceDisplay } from "./traces.js";
import { isNativeTraceObservation, type NativeTraceObservation } from "@cwb/runtime-core";
const base: NativeTraceObservation = {
  executionId: "e",
  attempt: 1,
  nativeThreadId: "thread-key",
  nativeTurnId: "turn-key",
  itemId: "item-key",
  eventId: "event-key",
  revision: 1,
  kind: "tool",
  toolKind: "command",
  state: "completed",
};
it("redacts the whole bounded window before clipping so secrets crossing truncation boundaries cannot leak", () => {
  const secret = "TRACE_SECRET_CROSS_BOUNDARY_CANARY",
    redact = (text: string) => new SecretOutput([secret]).push(text, true);
  const value = normalizeTrace(
    { ...base, output: "p ".repeat(32760) + secret + " end" },
    { conversationId: "c", agentId: "a" },
    redact,
  );
  expect(value.output).toContain("[REDACTED]");
  expect(value.output).not.toContain(secret.slice(0, 16));
  expect(value.nativeThreadId).toBe(base.nativeThreadId);
  const oversized = normalizeTrace(
    { ...base, output: "p ".repeat(131068) + secret },
    { conversationId: "c", agentId: "a" },
    redact,
  );
  expect(oversized.output).toBe("[oversized detail omitted]");
  expect(oversized.truncatedFields).toEqual(["output"]);
  const adapterOmitted = normalizeTrace(
    { ...base, output: "[oversized native detail omitted]" },
    { conversationId: "c", agentId: "a" },
    redact,
  );
  expect(adapterOmitted.truncatedFields).toEqual(["output"]);
});
it("keeps only safe URL origins and excludes image/base64 and local control endpoints", () => {
  const normalized = normalizeTrace(
    {
      ...base,
      input:
        "https://public.test/private/token-path https://public.test/?token=unknown ws://127.0.0.1:9222/devtools/session http://localhost:9222/json/version",
      output: "Bearer UNKNOWN_CREDENTIAL",
    },
    { conversationId: "c", agentId: "a" },
    (text) => text,
  );
  expect(normalized.input).toContain("https://public.test");
  expect(normalized.input).not.toMatch(/token-path|unknown|9222|devtools/);
  expect(normalized.output).not.toContain("UNKNOWN_CREDENTIAL");
  const image = normalizeTrace(
    { ...base, output: "data:image/png;base64," + "A".repeat(400) },
    { conversationId: "c", agentId: "a" },
    (text) => text.replaceAll("a", "[REDACTED]"),
  );
  expect(image.output).toBe("[image or encoded data omitted]");
});
it("bounds Unicode by bytes without cutting code points and rejects raw/unknown-tool detail objects", () => {
  const value = normalizeTrace(
    { ...base, kind: "reasoning", toolKind: undefined, text: "🙂 ".repeat(20000) },
    { conversationId: "c", agentId: "a" },
    (text) => text,
  );
  expect(Buffer.byteLength(value.text!)).toBeLessThanOrEqual(32768);
  expect(Buffer.from(value.text!).toString("utf8")).toBe(value.text);
  expect(value.truncatedFields).toContain("text");
  expect(isNativeTraceObservation({ ...base, input: "known command summary" })).toBe(true);
  expect(isNativeTraceObservation({ ...base, toolKind: "mcp", output: "projected result" })).toBe(true);
  expect(isNativeTraceObservation({ ...base, exitCode: 0 })).toBe(true);
  expect(isNativeTraceObservation({ ...base, exitCode: "7" })).toBe(false);
  expect(isNativeTraceObservation({ ...base, exitCode: 2147483648 })).toBe(false);
  expect(isNativeTraceObservation({ ...base, toolKind: "mcp", exitCode: 0 })).toBe(false);
  expect(isNativeTraceObservation({ ...base, params: { raw: "must not store" } })).toBe(false);
  expect(isNativeTraceObservation({ ...base, timing: { source: "observed", durationMs: -1 } })).toBe(false);
  const timing = {
    source: "engine" as const,
    durationMs: 2,
    observedWindow: { startedAt: "2026-11-17T00:00:00.000Z", finishedAt: "2026-11-17T00:00:00.003Z" },
  };
  expect(normalizeTrace({ ...base, timing }, { conversationId: "c", agentId: "a" }, (text) => text).timing).toEqual(
    timing,
  );
  expect(isNativeTraceObservation({ ...base, timing })).toBe(true);
  expect(
    isNativeTraceObservation({
      ...base,
      timing: { ...timing, observedWindow: { ...timing.observedWindow, finishedAt: "2026-11-16T00:00:00.003Z" } },
    }),
  ).toBe(false);
  expect(
    isNativeTraceObservation({
      ...base,
      timing: { ...timing, observedWindow: { ...timing.observedWindow, raw: "forbidden" } },
    }),
  ).toBe(false);
});

it("redacts structured tool bodies from the Worker boundary as well as direct adapter output", () => {
  const item = normalizeTrace(
    {
      ...base,
      input: JSON.stringify({
        arguments: { nested: { id_token: "CANARY", ordinary: "value", token_count: 4 } },
        result: 'summary\n{"password":"CANARY","headers":{"X-Other":"CANARY"}}',
        raw: 'mixed {"idToken":"CANARY"}',
      }),
      output: 'log: {"password":"CANARY"}',
    },
    { conversationId: "c", agentId: "a" },
    (value) => value,
  );
  expect(JSON.stringify(item)).not.toContain("CANARY");
  expect(item.input).toContain("value");
  expect(item.input).toContain("token_count");
  expect(item.output).not.toContain("CANARY");
  expect(safeTraceDisplay('log: {"password":"CANARY"}')).not.toContain("CANARY");
});

it("redacts with a bounded key match even for a long sequence without a credential delimiter", () => {
  const text = "_".repeat(200_000);
  const start = performance.now();
  expect(safeTraceDisplay(text)).toBe(text);
  expect(performance.now() - start).toBeLessThan(1500);
});
