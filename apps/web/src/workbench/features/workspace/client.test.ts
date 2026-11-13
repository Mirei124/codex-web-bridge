import { afterEach, expect, it, vi } from "vitest";
import { makeBridge, deferred } from "../../test-bridge";
import { WorkspaceClient } from "./client";
import type { WorkspaceFile, WorkspaceGitDiff, WorkspaceScope } from "@cwb/runtime-core";
const scope: WorkspaceScope = { conversationId: "c", cwd: "/work", root: "/work", scopeId: "a".repeat(64) };
const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
const clients: WorkspaceClient[] = [];
afterEach(() => {
  for (const client of clients.splice(0)) client.stop();
  vi.useRealTimers();
});
function fixture(remote = false) {
  const f = makeBridge();
  f.bridge.workspaceScope.mockResolvedValue(scope);
  f.bridge.workspaceTree.mockImplementation(async (q) => ({ scope, path: q.path ?? "", parent: null, entries: [] }));
  f.bridge.workspaceFile.mockImplementation(async (q) => ({
    scope,
    path: q.path,
    kind: "text",
    text: q.path,
    bytes: q.path.length,
    hash: "b".repeat(64),
  }));
  f.bridge.workspaceGitStatus.mockResolvedValue({
    scope,
    available: true,
    comparison: "raw",
    changes: [],
    partial: false,
    diagnostics: [],
  });
  f.bridge.workspaceGitHistory.mockResolvedValue({ scope, commits: [], offset: 0, hasMore: false });
  const client = new WorkspaceClient(f.bridge, {
    conversationId: "c",
    ...(remote ? { remote: { hostId: "host", instanceId: "instance" } } : {}),
  });
  clients.push(client);
  client.start(40);
  return { ...f, client };
}
it("ignores a late file and a late preview after switching to a different commit or tab", async () => {
  const f = fixture();
  await flush();
  const late = deferred<WorkspaceFile>();
  f.bridge.workspaceFile.mockReturnValueOnce(late.promise);
  const pending = f.client.file("old.txt");
  await f.client.file("current.txt");
  late.resolve({ scope, path: "old.txt", kind: "text", text: "OLD", bytes: 3, hash: "b".repeat(64) });
  await pending;
  expect(f.client.getState().file?.path).toBe("current.txt");
  const diff = deferred<WorkspaceGitDiff>();
  f.bridge.workspaceGitDiff.mockReturnValueOnce(diff.promise);
  const oldDiff = f.client.diff("a", "commit", "1".repeat(40));
  f.bridge.workspaceGitCommit.mockResolvedValue({ scope, commit: "2".repeat(40), changes: [] });
  await f.client.commit("2".repeat(40));
  diff.resolve({ scope, path: "a", kind: "commit", commit: "1".repeat(40), text: "old commit", binary: false });
  await oldDiff;
  expect(f.client.getState().commit?.commit).toBe("2".repeat(40));
  expect(f.client.getState().diff).toBeUndefined();
  f.bridge.workspaceGitDiff.mockResolvedValue({ scope, path: "a", kind: "working", text: "working", binary: false });
  await f.client.diff("a", "working");
  f.client.selectTab("history");
  await flush();
  expect(f.client.getState().diff).toBeUndefined();
  expect(f.client.getState().preview).toBeUndefined();
});
it("invalidates a same-string directory roundtrip on conversation.updated and rejects late reads", async () => {
  const f = fixture();
  await flush();
  const late = deferred<WorkspaceFile>();
  f.bridge.workspaceFile.mockReturnValueOnce(late.promise);
  const old = f.client.file("old.txt");
  const next = { ...scope, scopeId: "c".repeat(64) };
  f.bridge.workspaceScope.mockResolvedValue(next);
  f.emit({
    sequence: 41,
    event: { type: "conversation.updated", conversation: { id: "c", agentId: "a", cwd: "/work" } },
  });
  await flush();
  late.resolve({ scope, path: "old.txt", kind: "text", text: "OLD", bytes: 3, hash: "b".repeat(64) });
  await old;
  expect(f.client.getState().scope?.scopeId).toBe(next.scopeId);
  expect(f.client.getState().file).toBeUndefined();
});
it("refreshes on failed native tools before execution completion and ignores another conversation", async () => {
  vi.useFakeTimers();
  const f = fixture();
  await flush();
  f.client.selectTab("files");
  await flush();
  await f.client.file("a");
  f.bridge.workspaceFile.mockResolvedValue({
    scope,
    path: "a",
    kind: "text",
    text: "changed by failed tool",
    bytes: 22,
    hash: "b".repeat(64),
  });
  const event = {
    type: "tool.completed" as const,
    conversationId: "other",
    executionId: "e",
    attempt: 1,
    nativeThreadId: "s",
    nativeTurnId: "t",
    toolId: "tool",
    toolKind: "command" as const,
    outcome: "failed" as const,
  };
  f.emit({ sequence: 41, event });
  await vi.advanceTimersByTimeAsync(160);
  expect(f.bridge.workspaceFile).toHaveBeenCalledTimes(1);
  f.emit({ sequence: 42, event: { ...event, conversationId: "c" } });
  await vi.advanceTimersByTimeAsync(160);
  const file = f.client.getState().file;
  expect(file?.kind === "text" && file.text).toBe("changed by failed tool");
});
it("keeps an independent remote metadata cursor and clears old scope on rejected polling", async () => {
  vi.useFakeTimers();
  const f = fixture(true);
  await flush();
  f.bridge.workspaceEvents
    .mockResolvedValueOnce({ scope, events: [], sequence: 41, hasMore: true })
    .mockResolvedValueOnce({ scope, events: [], sequence: 42, hasMore: false });
  await vi.advanceTimersByTimeAsync(760);
  expect(f.bridge.workspaceEvents.mock.calls.map(([q]) => q.after)).toEqual([40, 41]);
  await f.client.file("a");
  f.bridge.workspaceEvents.mockRejectedValueOnce(Object.assign(Error("changed"), { statusCode: 409 }));
  await vi.advanceTimersByTimeAsync(750);
  expect(f.client.getState().scope).toBeUndefined();
  expect(f.client.getState().file).toBeUndefined();
});
it("does not dispatch or apply reads after its captured view is stopped", async () => {
  const f = fixture();
  await flush();
  const late = deferred<WorkspaceFile>();
  f.bridge.workspaceFile.mockReturnValueOnce(late.promise);
  const pending = f.client.file("a");
  f.client.stop();
  late.resolve({ scope, path: "a", kind: "text", text: "OLD", bytes: 3, hash: "b".repeat(64) });
  await pending;
  expect(f.client.getState().file).toBeUndefined();
});

it("recovers a file-read race when a later tool returns, without losing the selected preview", async () => {
  vi.useFakeTimers();
  const f = fixture();
  await flush();
  f.client.selectTab("files");
  await flush();
  await f.client.file("a");
  f.bridge.workspaceFile.mockRejectedValueOnce(Object.assign(Error("file changed during read"), { statusCode: 409 }));
  await f.client.file("a");
  expect(f.client.getState().scope?.scopeId).toBe(scope.scopeId);
  expect(f.client.getState().file).toBeUndefined();
  expect(f.client.getState().preview?.path).toBe("a");
  f.bridge.workspaceFile.mockResolvedValue({
    scope,
    path: "a",
    kind: "text",
    text: "new after tool",
    bytes: 14,
    hash: "b".repeat(64),
  });
  f.emit({
    sequence: 41,
    event: {
      type: "tool.completed",
      conversationId: "c",
      executionId: "e",
      attempt: 1,
      nativeThreadId: "s",
      nativeTurnId: "t",
      toolId: "tool",
      toolKind: "command",
      outcome: "failed",
    },
  });
  await vi.advanceTimersByTimeAsync(160);
  expect(f.client.getState().file).toMatchObject({ text: "new after tool" });
});
it("resumes metadata polling after a read race but removes old content if the actual directory scope changed", async () => {
  vi.useFakeTimers();
  const f = fixture(true);
  await flush();
  f.bridge.workspaceEvents.mockRejectedValue(Object.assign(Error("scope changed"), { statusCode: 409 }));
  await f.client.file("a");
  f.bridge.workspaceFile.mockRejectedValueOnce(Object.assign(Error("changed"), { statusCode: 409 }));
  await f.client.file("a");
  expect(f.client.getState().file).toBeUndefined();
  expect(f.client.getState().scope?.scopeId).toBe(scope.scopeId);
  await vi.advanceTimersByTimeAsync(760);
  expect(f.bridge.workspaceEvents).toHaveBeenCalledOnce();
  expect(f.client.getState().scope).toBeUndefined();
  expect(f.client.getState().file).toBeUndefined();
  const next = { ...scope, root: "/replacement", scopeId: "c".repeat(64) };
  f.bridge.workspaceScope.mockResolvedValue(next);
  await f.client.open();
  expect(f.client.getState().scope).toEqual(next);
});
