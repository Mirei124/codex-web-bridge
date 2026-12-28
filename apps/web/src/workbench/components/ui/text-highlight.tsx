import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";
import styles from "./text-highlight.module.css";

export function TextHighlight({ className, ...props }: ComponentProps<"mark">) {
  return <mark className={cn(styles.highlight, className)} {...props} />;
}

const highlightName = "workbench-text-match";

/** Register one range in its owning window without altering the DOM or the user's selection. */
export function holdTextHighlight(range: Range) {
  const owner = range.startContainer.ownerDocument?.defaultView;
  const registry = owner?.CSS?.highlights;
  if (!registry || !owner.Highlight) return undefined;
  const highlight = registry.get(highlightName) ?? new owner.Highlight();
  highlight.add(range);
  registry.set(highlightName, highlight);
  return () => {
    highlight.delete(range);
    if (!highlight.size && registry.get(highlightName) === highlight) registry.delete(highlightName);
  };
}
