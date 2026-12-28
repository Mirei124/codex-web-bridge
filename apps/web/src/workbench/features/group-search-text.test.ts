import type { GroupMessage } from "@cwb/runtime-core";
import { expect, it } from "vitest";
import { groupBodyRange, groupSearchMatch, literalGroupSearch, revealGroupBodyRange } from "./group-search-text";

it("keeps literal UTF-16 positions and complete hits across formatting, code and emoji", () => {
  const message: GroupMessage = {
    id: "reply",
    groupId: "group",
    sequence: 1,
    author: "member",
    text: "先看🙂 **Alpha** 和 `C++`",
    mentions: [],
    createdAt: "2026-12-28T00:00:00Z",
  };
  const term = "🙂 aLPHA 和 c++";
  const result = groupSearchMatch(message, literalGroupSearch(term), term);
  expect(result?.text.slice(result.index, result.index + result.length)).toBe("🙂 Alpha 和 C++");
  expect(result?.location.sourceOnly).toBeUndefined();
  const row = document.createElement("li");
  row.innerHTML = "<div data-message-selection><p>先看🙂 <strong>Alpha</strong> 和 <code>C++</code></p></div>";
  const range = groupBodyRange(row, result!.location);
  expect(range?.toString()).toBe("🙂 Alpha 和 C++");
  const formatted = { ...message, text: "Alpha 和 **Alpha**" };
  row.innerHTML = "<div data-message-selection><p>Alpha 和 <strong>Alpha</strong></p></div>";
  const source = groupSearchMatch(formatted, literalGroupSearch("**Alpha**"), "**Alpha**");
  const mapped = groupBodyRange(row, source!.location);
  expect(mapped?.toString()).toBe("Alpha");
  expect(mapped?.startContainer.parentElement?.tagName).toBe("STRONG");
  const syntax = groupSearchMatch(formatted, literalGroupSearch("**"), "**");
  expect(syntax?.location.sourceWord).toBeUndefined();
});

it("does not locate code-language or copy labels as code and handles a long pasted literal", () => {
  const row = document.createElement("li");
  row.innerHTML =
    '<div data-message-selection><div data-slot="code-block"><button>复制代码</button><pre><code>marker</code></pre></div></div>';
  expect(groupBodyRange(row, { term: "复制代码" })).toBeUndefined();
  expect(groupBodyRange(row, { term: "MARKER" })?.toString()).toBe("marker");

  const query = "x".repeat(25_000);
  expect(literalGroupSearch(query)("İ🙂" + query)).toEqual({ index: 3, length: query.length });
});

it("uses the reading viewport vertically and leaves enough inline space for the complete code hit", () => {
  const viewport = document.createElement("div");
  viewport.innerHTML = "<li><div data-message-selection><pre><code>echo fixture-keyword</code></pre></div></li>";
  const code = viewport.querySelector("pre")!;
  const range = groupBodyRange(viewport.querySelector("li")!, { term: "fixture-keyword" })!;
  Object.defineProperty(range, "getBoundingClientRect", {
    value: () => new DOMRect(400, 900, 92, 18),
  });
  Object.defineProperties(code, { clientWidth: { value: 100 }, scrollWidth: { value: 500 } });
  Object.defineProperty(viewport, "clientHeight", { value: 200 });
  code.getBoundingClientRect = () => new DOMRect(100, 900, 100, 18);
  viewport.getBoundingClientRect = () => new DOMRect(50, 100, 200, 200);
  expect(revealGroupBodyRange(viewport, range)).toBe(true);
  expect(code.scrollLeft).toBe(296);
  expect(viewport.scrollTop).toBe(709);
});
