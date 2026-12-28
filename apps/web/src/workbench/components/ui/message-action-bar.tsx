import { useRef, type ComponentProps, type ReactNode } from "react";
import { Ellipsis, type LucideIcon } from "lucide-react";
import { cn } from "../../lib/utils";
import { Button } from "./button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "./context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

export interface MessageAction {
  label: string;
  ariaLabel?: string;
  icon: LucideIcon;
  run(source: HTMLElement, selection?: string): void;
  primary?: boolean;
  disabled?: boolean;
  movesFocus?: boolean;
}

export function MessageActionEntry({
  actions,
  children,
  message,
  align,
  highlighted,
  className,
  ...props
}: ComponentProps<"li"> & {
  actions: readonly MessageAction[];
  children: ReactNode;
  message: ReactNode;
  align: "start" | "end";
  highlighted?: boolean;
}) {
  const row = useRef<HTMLLIElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const contextTarget = useRef<HTMLDivElement>(null);
  const movingFocus = useRef(false);
  const selection = useRef<string | undefined>(undefined);
  const selectedRanges = useRef<Range[]>([]);
  const readSelection = () => {
    const current = row.current?.ownerDocument.getSelection();
    const body = contextTarget.current?.querySelector("[data-message-selection]");
    selection.current =
      current?.anchorNode && current.focusNode && body?.contains(current.anchorNode) && body.contains(current.focusNode)
        ? current.toString() || undefined
        : undefined;
    selectedRanges.current =
      current && selection.current
        ? Array.from({ length: current.rangeCount }, (_, index) => current.getRangeAt(index).cloneRange())
        : [];
  };
  const invoke = (action: MessageAction, fromMenu: boolean) => {
    if (!row.current || action.disabled) return;
    movingFocus.current = fromMenu && !!action.movesFocus;
    action.run(row.current, selection.current);
    selection.current = undefined;
  };
  const afterMenu = (event: Event, source: HTMLElement | null) => {
    const move = movingFocus.current;
    movingFocus.current = false;
    const ranges = selectedRanges.current;
    selectedRanges.current = [];
    if (move) {
      event.preventDefault();
      return;
    }
    const current = source?.ownerDocument.getSelection();
    if (
      !source ||
      !current ||
      !ranges.length ||
      ranges.some((range) => !source.isConnected || !contextTarget.current?.contains(range.commonAncestorContainer))
    )
      return;
    event.preventDefault();
    source.focus({ preventScroll: true });
    current.removeAllRanges();
    for (const range of ranges) current.addRange(range);
  };
  return (
    <ContextMenu modal={false}>
      <li
        ref={row}
        tabIndex={0}
        data-highlighted={highlighted || undefined}
        className={cn(
          "group/message-entry relative min-w-0 wrap-anywhere focus-visible:outline-ring data-[highlighted=true]:rounded-md data-[highlighted=true]:bg-accent",
          className,
        )}
        onKeyDown={(event) => {
          if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
          if (event.target !== event.currentTarget && !contextTarget.current?.contains(event.target as Node)) return;
          if ((event.target as Element).closest("input,textarea,select,[contenteditable]")) return;
          const source = contextTarget.current;
          if (!source) return;
          event.preventDefault();
          const bounds = source.getBoundingClientRect();
          const owner = source.ownerDocument.defaultView;
          if (owner)
            source.dispatchEvent(
              new owner.MouseEvent("contextmenu", {
                bubbles: true,
                cancelable: true,
                clientX: bounds.left,
                clientY: bounds.top,
              }),
            );
        }}
        onPointerUp={(event) => {
          if (event.pointerType !== "touch" || (event.target as Element).closest("button,a,input,select,textarea"))
            return;
          if (!event.currentTarget.ownerDocument.getSelection()?.toString())
            menu.current?.focus({ preventScroll: true });
        }}
        {...props}
      >
        <ContextMenuTrigger asChild>
          <div ref={contextTarget} onContextMenu={readSelection}>
            {message}
          </div>
        </ContextMenuTrigger>
        {children}
        <div
          role="group"
          aria-label="消息操作"
          className={cn(
            "pointer-events-none absolute top-full z-10 flex gap-0.5 rounded-md border border-border bg-popover px-0.5 opacity-0 transition-[opacity,pointer-events] transition-discrete delay-200 duration-0",
            "group-hover/message-entry:pointer-events-auto group-hover/message-entry:opacity-100 group-hover/message-entry:delay-0 group-focus-within/message-entry:pointer-events-auto group-focus-within/message-entry:opacity-100 group-focus-within/message-entry:delay-0",
            align === "end" ? "end-0" : "start-0",
          )}
        >
          {actions
            .filter(({ primary }) => primary)
            .map((action) => (
              <Tooltip key={action.label}>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={action.ariaLabel ?? action.label}
                    disabled={action.disabled}
                    onMouseDown={(event) => {
                      readSelection();
                      if (selection.current) event.preventDefault();
                    }}
                    onClick={(event) => {
                      if (event.detail === 0) readSelection();
                      invoke(action, false);
                    }}
                  >
                    <action.icon aria-hidden />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{action.label}</TooltipContent>
              </Tooltip>
            ))}
          <DropdownMenu modal={false}>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    ref={menu}
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="消息更多操作"
                    onPointerDown={readSelection}
                    onKeyDown={readSelection}
                  >
                    <Ellipsis aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent side="bottom">消息更多操作</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align={align} onCloseAutoFocus={(event) => afterMenu(event, menu.current)}>
              {actions.map((action) => (
                <DropdownMenuItem key={action.label} disabled={action.disabled} onSelect={() => invoke(action, true)}>
                  <action.icon aria-hidden />
                  {action.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </li>
      <ContextMenuContent restoreFocus={() => row.current} onCloseAutoFocus={(event) => afterMenu(event, row.current)}>
        {actions.map((action) => (
          <ContextMenuItem key={action.label} disabled={action.disabled} onSelect={() => invoke(action, true)}>
            <action.icon aria-hidden />
            {action.label}
          </ContextMenuItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
}
