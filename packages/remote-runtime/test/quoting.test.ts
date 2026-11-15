import { expect, it } from "vitest";
import { shellQuote, commandLine } from "../src/index.js";
it("quotes every argument at the SSH shell boundary", () => {
  expect(commandLine("printf", ["a'b", "$(bad)"])).toBe("'printf' 'a'\\''b' '$(bad)'");
  expect(shellQuote("")).toBe("''");
});
