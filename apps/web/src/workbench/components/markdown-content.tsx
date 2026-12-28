import { Children, Fragment, isValidElement, type ReactNode } from "react";
import { cn } from "../lib/utils";

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

function isTableDivider(line: string, columns: number): boolean {
  const cells = splitTableRow(line);
  return cells.length === columns && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function inline(text: string, links = true): ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\[[^\]]+\]\([^\s)]+\))/g);
  return parts.filter(Boolean).map((part, index) => {
    if (part.startsWith("`") && part.endsWith("`")) return <code key={index}>{part.slice(1, -1)}</code>;
    if ((part.startsWith("**") && part.endsWith("**")) || (part.startsWith("__") && part.endsWith("__")))
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("~~") && part.endsWith("~~")) return <del key={index}>{part.slice(2, -2)}</del>;
    const link = /^\[([^\]]+)\]\(([^\s)]+)\)$/.exec(part);
    if (links && link && /^(https?:|mailto:)/i.test(link[2]))
      return (
        <a key={index} href={link[2]} target="_blank" rel="noreferrer">
          {link[1]}
        </a>
      );
    return <Fragment key={index}>{part}</Fragment>;
  });
}

type MarkdownOptions = {
  text: string;
  headingOffset?: number;
  links?: boolean;
  selectedLine?: number;
  renderCodeBlock?(code: string, language: string): ReactNode;
  focusableCodeBlocks?: boolean;
  truncated?: boolean;
};

export function MarkdownContent({ className, ...options }: MarkdownOptions & { className?: string }) {
  return <div className={cn("markdown-content", className)}>{markdownBlocks(options)}</div>;
}

function markdownBlocks({
  text,
  headingOffset = 0,
  links = true,
  selectedLine,
  renderCodeBlock,
  focusableCodeBlocks,
  truncated = false,
}: MarkdownOptions) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let index = 0;
  const target = (first: number, after: number) =>
    selectedLine !== undefined && selectedLine >= first && selectedLine < after
      ? { "data-markdown-target": true, tabIndex: -1 }
      : {};

  while (index < lines.length) {
    const line = lines[index];
    const first = index;
    if (!line.trim()) {
      index++;
      continue;
    }
    if (line.startsWith("```")) {
      const language = line.slice(3).trim();
      const code: string[] = [];
      index++;
      while (index < lines.length && !lines[index].startsWith("```")) code.push(lines[index++]);
      const closed = index < lines.length;
      if (closed) index++;
      if (renderCodeBlock && selectedLine === undefined && (closed || !truncated)) {
        blocks.push(<Fragment key={blocks.length}>{renderCodeBlock(code.join("\n"), language)}</Fragment>);
        continue;
      }
      blocks.push(
        <pre
          key={blocks.length}
          className="markdown-code"
          data-language={language || undefined}
          {...target(first, index)}
          {...(focusableCodeBlocks ? { tabIndex: 0 } : {})}
        >
          <code>{code.join("\n")}</code>
        </pre>,
      );
      continue;
    }
    const tableHeader = splitTableRow(line);
    if (line.includes("|") && index + 1 < lines.length && isTableDivider(lines[index + 1], tableHeader.length)) {
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
        const row = splitTableRow(lines[index]);
        if (row.length !== tableHeader.length) break;
        rows.push(row);
        index++;
      }
      blocks.push(
        <div className="markdown-table-wrap" key={blocks.length} tabIndex={0}>
          <table className="markdown-table" {...target(first, index)}>
            <thead>
              <tr>
                {tableHeader.map((cell, cellIndex) => (
                  <th key={cellIndex}>{inline(cell, links)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex}>{inline(cell, links)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      const Tag = `h${Math.max(1, Math.min(6, heading[1].length + headingOffset))}` as
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      blocks.push(
        <Tag key={blocks.length} {...target(index, index + 1)}>
          {inline(heading[2], links)}
        </Tag>,
      );
      index++;
      continue;
    }
    const list = /^\s*[-*+]\s+(.+)$/.exec(line);
    if (list) {
      const items: string[] = [];
      while (index < lines.length) {
        const item = /^\s*[-*+]\s+(.+)$/.exec(lines[index]);
        if (!item) break;
        items.push(item[1]);
        index++;
      }
      blocks.push(
        <ul key={blocks.length}>
          {items.map((item, itemIndex) => (
            <li key={itemIndex} {...target(first + itemIndex, first + itemIndex + 1)}>
              {inline(item, links)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }
    const paragraph: string[] = [line];
    index++;
    while (
      index < lines.length &&
      lines[index].trim() &&
      !lines[index].startsWith("```") &&
      !/^#{1,6}\s+/.test(lines[index])
    )
      paragraph.push(lines[index++]);
    blocks.push(
      <p key={blocks.length}>
        {paragraph.map((part, partIndex) => (
          <Fragment key={partIndex}>
            {partIndex > 0 && <br />}
            {selectedLine === first + partIndex ? (
              <span {...target(selectedLine, selectedLine + 1)}>{inline(part, links)}</span>
            ) : (
              inline(part, links)
            )}
          </Fragment>
        ))}
      </p>,
    );
  }
  return blocks;
}

/** Read the same parsed blocks as the renderer without mounting content into a document. */
export function plainMarkdownText(text: string): string {
  return markdownBlocks({ text })
    .map((node) => plainBlock(node))
    .join("\n\n");
}

/** Projection of the message renderer, excluding list prefixes and code actions. */
export function searchableMessageMarkdown(text: string): string {
  return markdownBlocks({ text, links: false })
    .map((node) => plainBlock(node, false))
    .join("\n\n");
}

function plainBlock(node: ReactNode, listPrefixes = true): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map((item) => plainBlock(item, listPrefixes)).join("");
  if (!isValidElement<{ children?: ReactNode }>(node)) return "";
  const children = node.props.children;
  if (node.type === "br") return "\n";
  if (node.type === "ul")
    return (
      Children.map(children, (item) => (listPrefixes ? "- " : "") + plainBlock(item, listPrefixes))?.join("\n") ?? ""
    );
  if (node.type === "tr") return Children.map(children, (item) => plainBlock(item, listPrefixes))?.join("\t") ?? "";
  if (node.type === "table" || node.type === "thead" || node.type === "tbody")
    return (
      Children.map(children, (item) => plainBlock(item, listPrefixes))
        ?.filter(Boolean)
        .join("\n") ?? ""
    );
  return plainBlock(children, listPrefixes);
}
