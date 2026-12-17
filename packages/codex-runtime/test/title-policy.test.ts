import { expect, it } from "vitest";
import { supportsCodexTitleMode } from "../src/title-policy.js";

it("accepts only independently verified title-mode versions and client identity", () => {
  for (const version of ["0.168.0", "0.169.0", "0.174.0"]) {
    expect(supportsCodexTitleMode(`cwb-title/${version} (Linux)`)).toBe(true);
    expect(supportsCodexTitleMode(`cwb-title/${version}`)).toBe(true);
  }
  for (const value of [
    undefined,
    "cwb-title/0.169.01",
    "cwb-title/0.169.1",
    "cwb-title/0.170.0",
    "cwb-title/0.174.01",
    "cwb-title/0.174.1",
    "cwb-title/0.175.0",
    "codex/0.174.0",
    "cwb-runtime/0.169.0",
    "codex/0.169.0",
  ])
    expect(supportsCodexTitleMode(value)).toBe(false);
});
