import type { GroupMessage } from "@cwb/runtime-core";
import { searchableMessageMarkdown } from "../components/markdown-content";

export interface GroupSearchLocation {
  term: string;
  sourceOnly?: boolean;
  sourceAnchor?: string;
  sourceWord?: { offset: number; length: number };
}

export function literalGroupSearch(term: string) {
  if (term.length <= 4096) {
    const pattern = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
    return (text: string) => {
      const match = pattern.exec(text);
      return match ? { index: match.index, length: match[0].length } : undefined;
    };
  }
  // A large pasted literal should not require compiling an unbounded regular expression.
  const folded = term.toLowerCase();
  return (text: string) => {
    const lower = text.toLowerCase();
    const index = lower.indexOf(folded);
    if (index < 0) return;
    if (lower.length === text.length) return { index, length: folded.length };
    const mapped = (boundary: number) => {
      let plain = 0;
      let transformed = 0;
      for (const character of text) {
        if (transformed >= boundary) break;
        transformed += character.toLowerCase().length;
        plain += character.length;
      }
      return plain;
    };
    const start = mapped(index);
    return { index: start, length: mapped(index + folded.length) - start };
  };
}

const renderedMessages = new WeakMap<GroupMessage, string>();
export function searchableGroupBody(message: GroupMessage) {
  if (message.author !== "member") return message.text;
  const cached = renderedMessages.get(message);
  if (cached !== undefined) return cached;
  const visible = searchableMessageMarkdown(message.text);
  renderedMessages.set(message, visible);
  return visible;
}

export function groupSearchMatch(message: GroupMessage, needle: ReturnType<typeof literalGroupSearch>, term: string) {
  const visible = searchableGroupBody(message);
  const rendered = needle(visible);
  if (rendered) return { text: visible, index: rendered.index, length: rendered.length, location: { term } };
  const source = needle(message.text);
  if (!source) return;
  const lastBreak = message.text.lastIndexOf("\n", source.index - 1);
  const nextBreak = message.text.indexOf("\n", source.index + source.length);
  const line = message.text.slice(lastBreak + 1, nextBreak < 0 ? undefined : nextBreak);
  const sourceAnchor = searchableMessageMarkdown(line).trim();
  const rawWord = message.text.slice(source.index, source.index + source.length);
  const displayed = searchableMessageMarkdown(rawWord).trim();
  const prefix = searchableMessageMarkdown(line.slice(0, source.index - lastBreak - 1)).trimStart();
  const expected = sourceAnchor.indexOf(displayed, prefix.length);
  const offset = expected >= 0 ? expected : sourceAnchor.indexOf(displayed);
  const sourceWord =
    displayed && displayed !== rawWord && offset >= 0 ? { offset, length: displayed.length } : undefined;
  return {
    text: message.text,
    index: source.index,
    length: source.length,
    location: {
      term,
      sourceOnly: true,
      sourceAnchor: sourceAnchor || undefined,
      sourceWord,
    } satisfies GroupSearchLocation,
  };
}

/** Match only rendered body text. Line and cell boundaries cannot create synthetic words. */
export function groupBodyRange(row: HTMLElement, location: GroupSearchLocation): Range | undefined {
  const body = row.querySelector("[data-message-selection]");
  const term = location.sourceOnly ? location.sourceAnchor : location.term;
  if (!body || !term) return;
  let text = "";
  const pieces: { node: Text; from: number; to: number }[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      const from = text.length;
      text += node.textContent ?? "";
      if (text.length > from) pieces.push({ node: node as Text, from, to: text.length });
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    if (element.matches('[data-slot="code-block"]')) {
      const code = element.querySelector("pre");
      if (code) walk(code);
      return;
    }
    if (element.matches("br")) {
      text += "\n";
      return;
    }
    for (const child of element.childNodes) walk(child);
    if (element.matches("p,pre,li,th,td,h1,h2,h3,h4,h5,h6")) text += "\n";
  };
  walk(body);
  const match = literalGroupSearch(term)(text);
  if (!match) return;
  const start = match.index + (location.sourceWord?.offset ?? 0);
  const end = start + (location.sourceWord?.length ?? match.length);
  const first = pieces.find(({ to }) => to > start);
  const last = pieces.find(({ to }) => to >= end);
  if (!first || !last) return;
  const range = row.ownerDocument.createRange();
  range.setStart(first.node, Math.max(0, start - first.from));
  range.setEnd(last.node, Math.min(end - last.from, last.node.length));
  return range;
}

export function revealGroupBodyRange(viewport: HTMLElement, range: Range) {
  const bounds = range.getBoundingClientRect();
  if (!bounds.width && !bounds.height) return false;
  const inlineScroll = range.startContainer.parentElement?.closest<HTMLElement>("pre,.markdown-table-wrap");
  if (inlineScroll && inlineScroll.scrollWidth > inlineScroll.clientWidth) {
    const frame = inlineScroll.getBoundingClientRect();
    const left = frame.left + inlineScroll.clientLeft;
    const width = inlineScroll.clientWidth;
    if (bounds.left < left || bounds.right > left + width)
      inlineScroll.scrollLeft += bounds.left - left - Math.max(0, (width - bounds.width) / 2);
  }
  const view = viewport.getBoundingClientRect();
  if (bounds.top < view.top || bounds.bottom > view.bottom)
    viewport.scrollTop += bounds.top - view.top - Math.max(0, (viewport.clientHeight - bounds.height) / 2);
  return true;
}
