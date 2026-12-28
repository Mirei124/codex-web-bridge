import { MarkdownContent } from "../markdown-content";
import { CodeBlock } from "./code-block";

/** Message-only typography for the existing safe Markdown parser. */
export function MessageMarkdown({ text, truncated }: { text: string; truncated?: boolean }) {
  return (
    <MarkdownContent
      text={text}
      headingOffset={2}
      links={false}
      truncated={truncated}
      focusableCodeBlocks={truncated}
      className="min-w-0 space-y-2 [&>.markdown-code]:overflow-x-auto [&>.markdown-code]:whitespace-pre [&_ul]:list-disc [&_ul]:ps-6 [&_:is(h3,h4,h5,h6)]:font-semibold [&_.markdown-table-wrap]:max-w-full [&_.markdown-table-wrap]:overflow-x-auto [&_table]:w-max [&_table]:min-w-full [&_table]:border-collapse [&_:is(th,td)]:border [&_:is(th,td)]:border-border [&_:is(th,td)]:px-3 [&_:is(th,td)]:py-1 [&_th]:text-start"
      renderCodeBlock={(code, language) => <CodeBlock text={code} language={language} />}
    />
  );
}
