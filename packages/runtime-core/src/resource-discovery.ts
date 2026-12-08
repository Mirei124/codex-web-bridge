export interface NativeResourceDiscovery {
  readonly initialized: boolean;
  readonly sources: readonly {
    source: "skills" | "codex" | "claude";
    state: "available" | "missing" | "unreadable" | "limit";
  }[];
  readonly items: readonly {
    source: "skills" | "codex" | "claude";
    ordinal: number;
    id: string;
    outcome: "registered" | "existing" | "unsupported" | "invalid" | "missing-variable" | "disabled" | "ignored";
  }[];
}
/** Exact public metadata only; no native file content, key, environment value or source path. */
export function isNativeResourceDiscovery(value: unknown): value is NativeResourceDiscovery {
  const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  const source = (v: unknown) => ["skills", "codex", "claude"].includes(v as string);
  return (
    object(value) &&
    Object.keys(value).length === 3 &&
    typeof value.initialized === "boolean" &&
    Array.isArray(value.sources) &&
    value.sources.length <= 3 &&
    new Set(value.sources.map((item: unknown) => object(item) && item.source)).size === value.sources.length &&
    value.sources.every(
      (item: unknown) =>
        object(item) &&
        Object.keys(item).length === 2 &&
        source(item.source) &&
        ["available", "missing", "unreadable", "limit"].includes(item.state as string),
    ) &&
    Array.isArray(value.items) &&
    value.items.length <= 600 &&
    new Set(value.items.map((item: unknown) => object(item) && item.id)).size === value.items.length &&
    value.items.every(
      (item: unknown) =>
        object(item) &&
        Object.keys(item).length === 4 &&
        source(item.source) &&
        Number.isSafeInteger(item.ordinal) &&
        (item.ordinal as number) >= 1 &&
        (item.ordinal as number) <= 200 &&
        typeof item.id === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(item.id) &&
        ["registered", "existing", "unsupported", "invalid", "missing-variable", "disabled", "ignored"].includes(
          item.outcome as string,
        ),
    )
  );
}
