import { expect, it } from "vitest";
import { sameToken } from "./auth.js";
it("compares bearer token bytes without accepting missing, partial or different-length credentials", () => {
  expect(sameToken("abc", "abc")).toBe(true);
  for (const value of [undefined, "", "ab", "abcd", "abd", "å"]) expect(sameToken(value, "abc")).toBe(false);
});
