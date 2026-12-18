export const traceToolContentLimit = 256 * 1024;
const oversized = "[oversized native detail omitted]";
const privateValue = "[private value omitted]";
const excludedKey = (key: string) => {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  return (
    /password|passwd|apikey|authorization|cookie|credential|privatekey|secret|token$|schema$/.test(normalized) ||
    [
      "env",
      "environment",
      "environmentvariables",
      "environmentvars",
      "envvars",
      "envvariables",
      "processenv",
      "headers",
      "httpheaders",
      "schema",
      "inputschema",
      "outputschema",
      "metadata",
      "meta",
      "base64",
      "bytes",
      "binary",
      "blob",
      "imageurl",
      "audiourl",
    ].includes(normalized)
  );
};
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export function tracePublicToolText(
  value: unknown,
  sanitize: (text: string) => string = (text) => text,
): string | undefined {
  if (value === undefined || value === null) return;
  let budget = traceToolContentLimit;
  let nodes = 0;
  const seen = new Set<object>();
  const visit = (input: unknown, depth: number): unknown => {
    if (++nodes > 2048 || depth > 16) throw Error("Trace content exceeds bounds");
    if (typeof input === "string") {
      budget -= input.length;
      if (budget < 0) throw Error("Trace content exceeds bounds");
      if (
        /data:(?:image|audio|video|application\/octet-stream)/i.test(input) ||
        /[A-Za-z0-9+/]{256,}={0,2}/.test(input)
      )
        return "[binary omitted]";
      if (/^\s*[\[{]/.test(input)) {
        try {
          const parsed = JSON.parse(input);
          if (parsed && typeof parsed === "object") return JSON.stringify(visit(parsed, depth + 1), null, 2);
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
        }
      }
      if (input.includes("\n")) {
        const lines = input.split("\n");
        if (lines.length <= 2048 && lines.some((line) => /^\s*[\[{]/.test(line))) {
          return lines.map((line) => visit(line, depth + 1)).join("\n");
        }
      }
      for (const match of input.matchAll(/(?:\\)?["']([A-Za-z0-9_-]{1,128})(?:\\)?["']\s*[:=]/g)) {
        if (excludedKey(match[1]!)) return privateValue;
      }
      // Mixed prose or malformed JSON may contain credential containers that cannot safely
      // be traversed as JSON. Omit that field rather than returning nested header/env values.
      if (
        /(?:["']?(?:headers|http_headers|env(?:ironment)?(?:_?vars|_?variables)?|(?:input|output)_?schema|credentials?)["']?\s*[:=]\s*[\[{])/i.test(
          input,
        )
      )
        return privateValue;
      return sanitize(input);
    }
    if (input === null || typeof input === "boolean" || typeof input === "number") return input;
    if (!Array.isArray(input) && !record(input)) return "[unsupported detail omitted]";
    if (seen.has(input)) throw Error("Cyclic trace content");
    seen.add(input);
    if (Array.isArray(input)) return input.map((part) => visit(part, depth + 1));
    if (["image", "inputImage", "inputAudio", "audio", "redacted_thinking"].includes(String(input.type)))
      return "[binary omitted]";
    const fields: [string, unknown][] = [];
    for (const [key, child] of Object.entries(input)) {
      budget -= key.length;
      if (budget < 0) throw Error("Trace content exceeds bounds");
      fields.push([sanitize(key), excludedKey(key) ? privateValue : visit(child, depth + 1)]);
    }
    return Object.fromEntries(fields);
  };
  try {
    const projected = visit(value, 0);
    const text = typeof projected === "string" ? projected : JSON.stringify(projected, null, 2);
    return text.length <= traceToolContentLimit ? text : oversized;
  } catch {
    return oversized;
  }
}

export function traceExitCode(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= -2147483648 && Number(value) <= 2147483647;
}
