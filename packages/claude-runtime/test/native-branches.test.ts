import { expect, it } from "vitest";
import { claudeBranchEvidence, claudeBranchNode } from "../src/native-branches.js";

const id = (part: number) => `00000000-0000-4000-8000-${String(part).padStart(12, "0")}`;
const sessionId = id(99);
function entry(index: number, parent: number, type: string, extra: Record<string, unknown> = {}) {
  return {
    uuid: id(index),
    parentUuid: id(parent),
    sessionId,
    type,
    message: { content: [{ type: "text", text: "synthetic private note" }] },
    ...extra,
  };
}
const graph = (entries: ReturnType<typeof entry>[]) =>
  new Map(
    entries.flatMap((value) => {
      const item = claudeBranchNode(value, sessionId);
      return item ? [[item.uuid, item.node] as const] : [];
    }),
  );

it("derives evidence for parallel human dialogue through attachment records without storing content", () => {
  const records = [
    entry(1, 0, "user"),
    entry(2, 1, "assistant"),
    entry(3, 2, "user"),
    entry(4, 3, "assistant"),
    entry(5, 3, "attachment"),
    entry(6, 5, "user"),
    entry(7, 6, "assistant"),
  ];
  const inputOnly = claudeBranchEvidence(graph(records.slice(0, -1)), new Set());
  const both = claudeBranchEvidence(graph(records), new Set());
  expect(inputOnly).toMatchObject([
    { id: id(3), digest: expect.stringMatching(/^[a-f0-9]{64}$/) },
    { id: id(6), digest: expect.stringMatching(/^[a-f0-9]{64}$/) },
  ]);
  expect(both).toEqual([...inputOnly, expect.objectContaining({ id: id(6) })]);
  expect(JSON.stringify(both)).not.toContain("private note");
  const follow = graph([...records, entry(8, 7, "user"), entry(9, 8, "assistant")]);
  expect(claudeBranchEvidence(follow, new Set()).filter(({ id: owner }) => owner !== id(8))).toEqual(both);
});

it("ignores linear extensions, tool and attachment activity, failed turns, subagents and compacted history", () => {
  const records = [
    entry(1, 0, "user"),
    entry(2, 1, "assistant"),
    entry(3, 2, "user"),
    entry(4, 3, "assistant"),
    entry(5, 4, "user"), // not yet in the SDK projection but on the visible chain
    entry(6, 2, "attachment"),
    entry(7, 2, "user", { message: { content: [{ type: "tool_result", tool_use_id: "fixture" }] } }),
    entry(8, 2, "assistant", { message: { content: [{ type: "tool_use" }] } }),
    entry(9, 2, "user", { isSidechain: true }),
    entry(10, 2, "user", { isMeta: true }),
    entry(11, 2, "assistant"), // separately excluded SDK/API error
    entry(12, 2, "system", { subtype: "compact_boundary" }),
    entry(13, 12, "user"),
    entry(14, 2, "user", { sessionId: id(98) }),
    entry(15, 2, "user", { isCompactSummary: true }),
    entry(16, 15, "user"),
  ];
  expect(claudeBranchEvidence(graph(records), new Set([id(11)]))).toEqual([]);
});
