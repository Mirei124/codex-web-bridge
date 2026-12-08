import { expect, it } from "vitest";
import { workspaceInput } from "./workspace-policy.js";
const target = { conversationId: "c", scopeId: "a".repeat(64) },
  remote = { hostId: "12345678-1234-4234-8234-123456789abc", instanceId: "12345678-1234-4234-8234-123456789abd" };
it("binds fixed workspace reads to conversation/scope/device while preserving literal filenames", () => {
  expect(workspaceInput("workspaceScope", { conversationId: "c", remote })).toEqual({ conversationId: "c", remote });
  for (const path of ["-file\tline\n.txt", "nested/a\\b.txt", ":(glob)*.txt"])
    expect(workspaceInput("workspaceFile", { ...target, path, remote })).toEqual({ ...target, path, remote });
  expect(workspaceInput("workspaceTree", { ...target, path: "" })).toEqual({ ...target, path: "" });
});
it("rejects generic URLs/methods/shells, traversal, wrong device identity and invalid history/diff fields", () => {
  for (const input of [
    { ...target, path: "file", url: "/etc/passwd" },
    { ...target, path: "file", method: "POST" },
    { ...target, path: "file", shell: "true" },
    { ...target, path: "../escape" },
    { ...target, path: "/etc/passwd" },
    { ...target, path: "file", remote: { ...remote, token: "secret" } },
    { ...target, path: "file", remote: { ...remote, instanceId: "changed" } },
  ])
    expect(() => workspaceInput("workspaceFile", input)).toThrow();
  expect(() => workspaceInput("workspaceScope", target)).toThrow();
  expect(() => workspaceInput("workspaceGitDiff", { ...target, path: "file", kind: "commit" })).toThrow();
  expect(() => workspaceInput("workspaceGitCommit", { ...target, commit: "HEAD" })).toThrow();
  expect(() => workspaceInput("workspaceGitHistory", { ...target, offset: 10001 })).toThrow();
});

it("keeps tool-event cursors bounded and rejects nonmetadata query capabilities before host dispatch", () => {
  expect(workspaceInput("workspaceEvents", { ...target, after: 0, limit: 500, remote })).toEqual({
    ...target,
    after: 0,
    limit: 500,
    remote,
  });
  for (const input of [
    { ...target },
    { ...target, after: -1 },
    { ...target, after: Number.MAX_SAFE_INTEGER + 1 },
    { ...target, after: 0, limit: 501 },
    { ...target, after: 0, path: "file" },
  ])
    expect(() => workspaceInput("workspaceEvents", input)).toThrowError(expect.objectContaining({ statusCode: 400 }));
});

it("allows only bounded literal search text in a captured workspace path search", () => {
  expect(workspaceInput("workspaceSearchPaths", { ...target, query: "", remote })).toEqual({
    ...target,
    query: "",
    remote,
  });
  for (const input of [
    { ...target },
    { ...target, query: "a".repeat(257) },
    { ...target, query: "a\0b" },
    { ...target, query: "name", root: "/other" },
  ]) {
    expect(() => workspaceInput("workspaceSearchPaths", input)).toThrowError(
      expect.objectContaining({ statusCode: 400 }),
    );
  }
});
