import { afterEach, expect, it, vi } from "vitest";
import { randomId } from "./random-id";
afterEach(() => vi.unstubAllGlobals());
it("uses native UUIDs when the browser provides them", () => {
  const getRandomValues = vi.fn();
  vi.stubGlobal("crypto", { randomUUID: () => "native-id", getRandomValues });
  expect(randomId()).toBe("native-id");
  expect(getRandomValues).not.toHaveBeenCalled();
});
it("creates valid version-four IDs without randomUUID on plain HTTP", () => {
  let fill = 0;
  vi.stubGlobal("crypto", { getRandomValues: (bytes: Uint8Array) => bytes.fill(fill++) });
  const first = randomId(),
    second = randomId();
  expect(first).toBe("00000000-0000-4000-8000-000000000000");
  expect(second).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(second).not.toBe(first);
});
it("propagates entropy failure rather than substituting weaker randomness", () => {
  vi.stubGlobal("crypto", {
    getRandomValues: () => {
      throw Error("entropy unavailable");
    },
  });
  expect(randomId).toThrow("entropy unavailable");
});
