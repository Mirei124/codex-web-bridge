import { expect, it } from "vitest";
import { nativeResumeCommand } from "./native-sessions.js";

it("quotes the entire directory and consumes the session ID as a literal CLI value", () => {
  const cwd = "/projects/team's $(false)";
  const id = "00000000-0000-4000-8000-000000000007";
  expect(nativeResumeCommand("codex", cwd, id)).toBe(`cd '/projects/team'"'"'s $(false)' && codex resume -- '${id}'`);
  expect(nativeResumeCommand("claude", cwd, id)).toBe(`cd '/projects/team'"'"'s $(false)' && claude --resume='${id}'`);
  expect(nativeResumeCommand("codex", "/x\nrm", id)).toBeUndefined();
  expect(nativeResumeCommand("claude", "/x", "id;bad")).toBeUndefined();
  expect(nativeResumeCommand("codex", "relative", id)).toBeUndefined();
  expect(nativeResumeCommand("claude", cwd, "-native")).toBeUndefined();
});
