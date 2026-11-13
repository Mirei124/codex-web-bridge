import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { workspaceReply } from "./workspace-replies.js";
const scope = { conversationId: "c", cwd: "/workspace", root: "/workspace", scopeId: "a".repeat(64) };
it("rejects cross-conversation/scope/path replies and active or mislabeled image data", () => {
  expect(() =>
    workspaceReply("tree", { scope: { ...scope, conversationId: "other" }, path: "", parent: null, entries: [] }, "c", {
      scopeId: scope.scopeId,
    }),
  ).toThrow();
  expect(() =>
    workspaceReply("tree", { scope: { ...scope, scopeId: "b".repeat(64) }, path: "", parent: null, entries: [] }, "c", {
      scopeId: scope.scopeId,
    }),
  ).toThrow();
  expect(() =>
    workspaceReply("file", { scope, path: "other", kind: "text", text: "hello", bytes: 5, hash: "a".repeat(64) }, "c", {
      scopeId: scope.scopeId,
      path: "file",
    }),
  ).toThrow();
  const svg = Buffer.from("<svg/>");
  const image = {
    scope,
    path: "file",
    kind: "image",
    mimeType: "image/png",
    bytes: svg.length,
    hash: "a".repeat(64),
    data: svg.toString("base64"),
  };
  expect(() => workspaceReply("file", image, "c", { scopeId: scope.scopeId, path: "file" })).toThrow();
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  expect(
    workspaceReply(
      "file",
      {
        ...image,
        bytes: png.length,
        data: png.toString("base64"),
        hash: createHash("sha256").update(png).digest("hex"),
      },
      "c",
      {
        scopeId: scope.scopeId,
        path: "file",
      },
    ),
  ).toMatchObject({ mimeType: "image/png" });
  expect(() =>
    workspaceReply("file", { ...image, mimeType: "image/svg+xml" }, "c", { scopeId: scope.scopeId, path: "file" }),
  ).toThrow();
});

it("projects remote tool events to metadata only rather than forwarding extra wire fields", () => {
  const event = {
    type: "tool.completed",
    conversationId: "c",
    executionId: "e",
    attempt: 1,
    nativeThreadId: "session",
    nativeTurnId: "turn",
    toolId: "t",
    toolKind: "command",
    outcome: "failed",
    params: { command: "private-tool-body" },
  };
  const result = workspaceReply(
    "events",
    {
      scope: { ...scope, token: "private-tool-body" },
      events: [{ sequence: 2, event, body: "private-tool-body" }],
      sequence: 3,
      hasMore: false,
      body: "private-tool-body",
    },
    "c",
    { scopeId: scope.scopeId, after: 1 },
  );
  expect(Object.keys(result.events[0].event)).toHaveLength(9);
  expect(JSON.stringify(result)).not.toContain("private-tool-body");
  expect(() =>
    workspaceReply(
      "events",
      { scope, events: [{ sequence: 2, event: { ...event, conversationId: "other" } }], sequence: 3, hasMore: false },
      "c",
      { scopeId: scope.scopeId, after: 1 },
    ),
  ).toThrow();
});
