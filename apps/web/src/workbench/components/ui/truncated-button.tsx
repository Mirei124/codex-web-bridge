import type { ComponentProps } from "react";
import { Button } from "./button";
import { ActionTooltip } from "./action-tooltip";
import { cn } from "../../lib/utils";

/** One selectable line, with its complete text available to pointer and keyboard users. */
export function TruncatedButton({
  children,
  description,
  className,
  ...props
}: ComponentProps<typeof Button> & { description: string }) {
  return (
    <ActionTooltip disableHoverableContent content={description} contentClassName="pointer-events-none">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={cn(
          "w-full min-w-0 shrink-0 justify-start focus-visible:ring-0 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2! focus-visible:outline-ring",
          className,
        )}
        {...props}
      >
        <span className="min-w-0 truncate">{children}</span>
      </Button>
    </ActionTooltip>
  );
}
