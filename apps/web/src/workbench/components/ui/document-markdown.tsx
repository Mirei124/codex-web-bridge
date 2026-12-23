import type { ComponentPropsWithRef } from "react";
import { MarkdownContent } from "../markdown-content";
import { cn } from "../../lib/utils";
import styles from "./typeset.module.css";

/** Shared document typography for the existing safe Markdown parser. */
export function DocumentMarkdown({
  text,
  headingOffset,
  selectedLine,
  className,
  ...props
}: ComponentPropsWithRef<"div"> & {
  text: string;
  headingOffset?: number;
  selectedLine?: number;
}) {
  return (
    <div data-slot="document-markdown" className={cn("min-w-0", className)} {...props}>
      <MarkdownContent
        text={text}
        headingOffset={headingOffset}
        selectedLine={selectedLine}
        links={false}
        focusableCodeBlocks
        className={styles.typeset}
      />
    </div>
  );
}
